import { AsyncLocalStorage } from "node:async_hooks";
import type { ChannelAdapter } from "./base";
import type { ChannelCapability, ChannelStatus, MessageHandler, OutgoingMessage } from "../types";
import type { QqMigrationLegacyPort } from "../../qq-modules/migration";
import type { QqModuleManager } from "../../qq-modules/manager";
import { QqModuleAdapter } from "./qq-module-adapter";

type Legacy = ChannelAdapter & QqMigrationLegacyPort & {
  /** Trusted legacy-only proof; never supplied by an incoming message or renderer. */
  captureAdmittedInboundForDrain?(): () => boolean;
};
/** Register exactly this adapter under qq. The coordinator owns module staging and
 * activation; attaching a manager never starts it. No persisted choice is live proof.
 * `blocked` is a trusted host startup decision (recovery/first setup), not renderer input. */
export class QqRoutingAdapter implements ChannelAdapter, QqMigrationLegacyPort {
  readonly id = "qq" as const;
  readonly displayName = "QQ";
  onMessage: MessageHandler | null = null;
  private module?: QqModuleAdapter;
  private unsubscribeModuleStatus?: () => void;
  private mode: "legacy" | "blocked" | "module";
  private generation = 0;
  private stoppedForSwitch: boolean;
  private busy = false;
  private operation?: Promise<unknown>;
  private stopping?: Promise<void>;
  private stopRequested = false;
  private closed = false;
  private legacyDraining = false;
  private legacyDrainAdmission?: () => boolean;
  private protectedOperations = 0;
  private moduleDraining = false;
  private readonly turns = new AsyncLocalStorage<number>();
  constructor(private readonly legacy: Legacy, initial: "legacy" | "blocked" = "legacy", private readonly onStatusChanged?: () => void,
    private readonly legacyStartupMode?: () => "legacy" | "blocked",
    private readonly legacyEnabled: () => boolean = () => true) {
    this.mode = initial;
    this.stoppedForSwitch = false;
    this.wire(legacy, 0, "legacy");
  }
  private wire(adapter: ChannelAdapter, generation: number, driver: "legacy" | "module"): void {
    adapter.onMessage = (message) => {
      if (this.closed || this.mode !== driver || this.generation !== generation || message.channel !== "qq"
        || (driver === "legacy" && this.legacyDraining && this.legacyDrainAdmission?.() !== true)
        || (driver === "module" && (this.moduleDraining || !this.module?.manager.getActiveMigrationIdentity()))) return Promise.resolve(null);
      return this.turns.run(generation, () => this.onMessage?.(message) ?? Promise.resolve(null));
    };
  }
  private notifyStatus(): void {
    if (!this.closed) try { this.onStatusChanged?.(); } catch { /* broadcast is observational */ }
  }
  private blockRoute(): void {
    const changed = this.mode !== "blocked";
    this.unsubscribeModuleStatus?.();
    this.unsubscribeModuleStatus = undefined;
    this.mode = "blocked"; this.generation++;
    this.legacyDrainAdmission = undefined;
    if (changed) this.notifyStatus();
  }
  isLegacyBlocked(): boolean { return this.mode !== "legacy"; }
  /** The current live route and the durable permission to start a new legacy
   * listener are different. A failed confirmed transaction may have left intent
   * on disk before the old route was stopped. Never auto-start through it. */
  isLegacyStartBlocked(): boolean {
    if (this.isLegacyBlocked()) return true;
    try { return !!this.legacyStartupMode && this.legacyStartupMode() !== "legacy"; }
    catch { return true; }
  }
  /** Ordinary settings changes must not interrupt the an approved QQ lifecycle operation. */
  shouldPreserveForSettingsRestart(): boolean {
    return this.isLegacyBlocked() || this.legacyDraining || this.protectedOperations > 0;
  }
  async protectConfirmedOperation<T>(confirm: () => T | Promise<T>): Promise<T> {
    this.protectedOperations++;
    try { return await confirm(); }
    finally { this.protectedOperations--; }
  }
  getDriver(): "legacy" | "blocked" | "module" { return this.mode; }
  get capability(): ChannelCapability { return this.module?.capability ?? this.legacy.capability; }
  private runOperation<T>(work: () => Promise<T>, immediate = false): Promise<T> {
    this.busy = true;
    let operation: Promise<T>;
    if (immediate) {
      // Install the operation lock before calling the legacy stop code, which
      // cuts off new admissions synchronously. Deferring it opens a microtask gap.
      let resolve!: (value: T | PromiseLike<T>) => void, reject!: (reason: unknown) => void;
      operation = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
      this.operation = operation;
      try { void work().then(resolve, reject); } catch (error) { reject(error); }
    } else {
      operation = Promise.resolve().then(work);
      this.operation = operation;
    }
    return operation.finally(() => {
      if (this.operation === operation) { this.operation = undefined; this.busy = false; }
    });
  }
  async start(signal?: AbortSignal): Promise<void> {
    if (this.busy || this.stopping || this.closed) throw new Error("QQ_ROUTING_BUSY");
    // startAll / settings restart must not replay a migration or silently fall back.
    if (this.mode !== "legacy") throw new Error("QQ_ROUTING_EXPLICIT_ACTIVATION_REQUIRED");
    this.stopRequested = false;
    await this.runOperation(async () => {
      if (this.closed || this.stopRequested) throw new Error("QQ_ROUTING_BUSY");
      // Re-read durable state at the actual start boundary, not only when the
      // app constructs the router or the ordinary restart is first requested.
      if (this.isLegacyStartBlocked()) {
        this.stoppedForSwitch = false;
        this.blockRoute();
        throw new Error("QQ_ROUTING_EXPLICIT_ACTIVATION_REQUIRED");
      }
      if (this.legacyEnabled()) await this.legacy.start(signal);
    });
  }
  stop(): Promise<void> {
    this.stopRequested = true; // Revoke attachment before waiting for in-flight work.
    if (this.stopping) return this.stopping;
    const operation = this.operation;
    this.stopping = (async () => {
      try { await operation; } catch { /* A failed start/drain still requires stop. */ }
      this.busy = true;
      try {
        if (this.module) await this.module.stop();
        else await this.legacy.stop();
      } catch (error) {
        if (this.mode === "legacy") this.blockRoute();
        throw error;
      } finally { this.busy = false; }
      // Ordinary legacy stop is not independently verified listener-exit proof.
    })().finally(() => { this.stopping = undefined; });
    return this.stopping;
  }
  /** Application/service teardown is terminal for this route instance. Ordinary
   * stop remains recoverable only through a new explicit all-driver proof. */
  shutdown(): Promise<void> {
    this.closed = true;
    this.unsubscribeModuleStatus?.();
    this.unsubscribeModuleStatus = undefined;
    return this.stop();
  }
  async send(message: OutgoingMessage): Promise<{ ok: boolean; error?: string }> {
    const turn = this.turns.getStore();
    if ((this.closed && turn === undefined) || message.channel !== "qq" || (turn !== undefined && turn !== this.generation)
      || this.mode === "blocked" || (this.moduleDraining && turn === undefined) || (this.mode === "legacy" && this.legacyDraining && turn === undefined)) return { ok: false, error: "QQ_ROUTING_REVOKED" };
    if (this.mode === "module") return this.module!.send(message);
    return this.legacy.send(message);
  }
  getStatus(): ChannelStatus {
    if (this.mode === "blocked") return { enabled: false, phase: "error", message: "QQ_ROUTING_EXPLICIT_ACTIVATION_REQUIRED" };
    return this.mode === "module" ? this.module!.getStatus() : this.legacy.getStatus();
  }
  getMigrationIdentity(): ReturnType<QqMigrationLegacyPort["getMigrationIdentity"]> {
    return this.mode === "legacy" && !this.busy && !this.legacyDraining ? this.legacy.getMigrationIdentity() : null;
  }
  async prepareMigrationStop(input: Parameters<QqMigrationLegacyPort["prepareMigrationStop"]>[0]): ReturnType<QqMigrationLegacyPort["prepareMigrationStop"]> {
    if (this.mode !== "legacy" || this.busy || this.stopping || this.stopRequested || this.closed) throw new Error("QQ_ROUTING_BUSY");
    this.legacyDraining = true; this.stoppedForSwitch = false;
    // The legacy adapter owns admission before asynchronous parsing. Snapshot
    // it now, then seal the underlying admission path in this same call.
    try { this.legacyDrainAdmission = this.legacy.captureAdmittedInboundForDrain?.(); }
    catch { this.legacyDrainAdmission = undefined; } // Missing proof never grants admission.
    return this.runOperation(async () => { try {
      const result = await this.legacy.prepareMigrationStop(input);
      this.stoppedForSwitch = result.safeToSwitch && result.drained && result.stopped;
      return result;
    } finally {
      // A failed/uncertain stop also blocks restart. Never revive a quiesced legacy driver.
      this.blockRoute();
    } }, true);
  }
  /** First setup/recovery must prove the old runtime absent independently. Blocking
   * survives verification failure and does not itself constitute stop proof. */
  async prepareFirstSetup(verifyStopped: () => Promise<boolean>): Promise<boolean> {
    if (this.busy || this.stopping || this.stopRequested || this.closed || this.module || this.stoppedForSwitch) throw new Error("QQ_ROUTING_BUSY");
    this.blockRoute();
    return this.runOperation(async () => { this.stoppedForSwitch = await verifyStopped(); return this.stoppedForSwitch; });
  }
  /** Explicit recovery/reconfiguration, never generic startAll. Existing module
   * turns may finish during its bounded drain; no new work can enter. A stopped
   * manager is necessary but not sufficient: the host must independently prove
   * ALL QQ drivers absent (including processes from an earlier host instance). */
  async prepareReactivation(verifyAllDriversStopped: () => Promise<boolean>, options: { allowAttach?: boolean } = {}): Promise<boolean> {
    if (this.busy || this.stopping || this.closed || this.mode === "legacy") throw new Error("QQ_ROUTING_BUSY");
    this.stopRequested = false; // Explicit new proof can recover a completed ordinary stop.
    this.stoppedForSwitch = false; this.moduleDraining = true;
    return this.runOperation(async () => {
      try {
        if (this.module) {
          await this.module.stop();
          if (!this.module.manager.isStoppedForMigration()) return false;
        }
        this.blockRoute();
        if (!await verifyAllDriversStopped() || this.stopRequested) return false;
        if (this.module) this.module.onMessage = null;
        this.module = undefined;
        this.stoppedForSwitch = options.allowAttach !== false;
        return true;
      } finally {
        // A failed stop/proof cannot fall back to either old driver. Keep the old
        // manager reference until proof succeeds, so later shutdown still stops it.
        this.blockRoute(); this.moduleDraining = false;
      }
    });
  }
  /** Trusted factory calls after legacy stop proof and BEFORE stageForMigration.
   * Install-only and generic restart cannot invoke this. No automatic fallback. */
  attachModule(manager: QqModuleManager): void {
    if (this.busy || this.stopping || this.stopRequested || this.closed || this.mode !== "blocked" || !this.stoppedForSwitch || this.module) throw new Error("QQ_ROUTING_SWITCH_UNCONFIRMED");
    if (!["disabled", "stopped"].includes(manager.getState().phase)) throw new Error("QQ_ROUTING_MODULE_ALREADY_STARTED");
    this.module = new QqModuleAdapter(manager);
    this.mode = "module"; this.generation++; this.stoppedForSwitch = false;
    const generation = this.generation;
    this.wire(this.module, generation, "module");
    this.unsubscribeModuleStatus = manager.subscribeState(() => {
      if (this.mode === "module" && this.generation === generation && this.module?.manager === manager) this.notifyStatus();
    });
    this.notifyStatus();
  }
}
