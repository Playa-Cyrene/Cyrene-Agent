import { readQqLifecycleDiagnostics } from "./lifecycle-diagnostics";
import { join } from "node:path";
import { lstatSync } from "node:fs";
import type { QqRuntimeConfig } from "../../shared/qq-module";
import type { QqModuleActionCommand, QqModuleActionResult } from "../../shared/qq-module-actions";
import type { QqRoutingAdapter } from "../channels/adapters/qq-routing-adapter";
import { QqInstallationController } from "./installation-controller";
import { QqPackageStore } from "./package-store";
import type { QqPackageVerificationContext, QqSignedPackage } from "./package-verifier";
import { QqMigrationCoordinator, type QqMigrationLegacyPort } from "./migration";
import { QqMigrationError, type QqMigrationPlan, type QqMigrationSecretStorage } from "./migration-plan";
import { QqMigrationStore } from "./migration-store";
import { QqFirstSetupCoordinator } from "./first-setup";
import { QqAdoptionIntentStore } from "./adoption-intent";
import { QqFirstSetupStore } from "./first-setup-store";
import { QqRecoveryStore } from "./recovery-store";
import { QqRecoveryCoordinator, readQqRecoveryOrigin, type QqRecoveryBaseline, type QqRecoveryDesired } from "./recovery";
import { getQqStartupMode, qqLifecyclePaths, qqFirstSetupLockPath } from "./startup-recovery";
import { createQqTrustedRuntimeFactory } from "./trusted-runtime-factory";

export interface QqModuleHostOptions {
  /** All inputs originate in reviewed MAIN-process composition, never renderer input.
   * There is deliberately no default publisher, URL, release key or environment override. */
  userDataPath: string;
  router: QqRoutingAdapter;
  verificationContext(): QqPackageVerificationContext;
  candidate(): QqSignedPackage;
  readLegacySettings(): Uint8Array;
  /** Optional reviewed production adoption wrapper around this same router. */
  migrationLegacy?: QqMigrationLegacyPort;
  prepareConfirmedMigration?(plan: QqMigrationPlan, token: string): (confirmedToken: string) => void;
  secureStorage: QqMigrationSecretStorage;
  appName: string;
  readFirstConfiguration(accountId: string): QqRuntimeConfig;
  /** Must read a secure host credential; no plaintext/obfuscation fallback. */
  readFirstCredential(): string;
  verifyNoLegacyDriver(): Promise<boolean>;
  /** Optional reviewed MAIN-only lifecycle binding. Legacy-absence proof is not
   * sufficient: these must cover every old QQ process, including a prior host.
   * No defaults, renderer config, key, credential or process-absence assumptions. */
  lifecycle?: {
    /** credentialRevision is a nonsecret secure-storage generation, never a token/hash. */
    readDesired(baseline: QqRecoveryBaseline, action: "recover" | "reconfigure"): QqRecoveryDesired;
    readCredential(snapshot: QqRecoveryDesired): string;
    verifyAllDriversStopped(snapshot?: QqRecoveryDesired): Promise<boolean>;
    verifyNoOtherDrivers(): Promise<boolean>;
  };
  createTransport?: Parameters<typeof createQqTrustedRuntimeFactory>[0]["createTransport"];
  backendReconnectTimeoutMs?: number;
}
/** Actual host composition of signed package store, verified runtime factory,
 * single QQ route, migration and independent first setup. Constructing does not
 * read disk or start drivers. Production may inject it only after release policy
 * and acceptance are approved; current startup supplies no such configuration. */
export class QqModuleHostService {
  private readonly packages: QqPackageStore;
  private readonly migrationStore: QqMigrationStore;
  private readonly setupStore: QqFirstSetupStore;
  private readonly installation: QqInstallationController;
  private readonly factory: ReturnType<typeof createQqTrustedRuntimeFactory>;
  private setup?: QqFirstSetupCoordinator;
  private readonly recovery?: QqRecoveryCoordinator;
  private readonly recoveryStore: QqRecoveryStore;
  private pending?: { kind: "install" | "migration" | "setup" | "recovery" | "reconfigure"; id: string; accountId?: string; retry?: boolean };
  private operation?: Promise<QqModuleActionResult>;
  private closing = false;
  private readonly shutdownController = new AbortController();
  private disabledThisSession = false;
  constructor(private readonly options: QqModuleHostOptions) {
    const paths = qqLifecyclePaths(options.userDataPath);
    this.packages = new QqPackageStore(join(options.userDataPath, "qq-module-packages"), options.verificationContext);
    this.migrationStore = new QqMigrationStore(paths.migration);
    this.setupStore = new QqFirstSetupStore(paths.firstSetup);
    this.recoveryStore = new QqRecoveryStore(paths.recovery);
    const runtime = createQqTrustedRuntimeFactory({ createTransport: options.createTransport, packages: this.packages, mediaCacheDirectory: join(options.userDataPath, "qq-module-media") });
    this.factory = {
      verifyCandidate: runtime.verifyCandidate,
      createModule: (input, id) => {
        if (this.closing) throw new Error("QQ_HOST_CLOSING");
        const manager = runtime.createModule(input, id);
        options.router.attachModule(manager);
        return manager;
      },
    };
    if (options.lifecycle) {
      const lifecycle = options.lifecycle;
      this.recovery = new QqRecoveryCoordinator({ store: this.recoveryStore,
        readSource: () => readQqRecoveryOrigin(this.setupStore, this.migrationStore),
        readConfiguration: lifecycle.readDesired, readCredential: lifecycle.readCredential,
        secureStorage: options.secureStorage, verifyCandidate: this.factory.verifyCandidate,
        prepareAllDriversStopped: (snapshot) => options.router.prepareReactivation(() => lifecycle.verifyAllDriversStopped(snapshot), { allowAttach: snapshot.enabled }),
        verifyNoOtherDrivers: lifecycle.verifyNoOtherDrivers, createModule: this.factory.createModule,
        backendReconnectTimeoutMs: options.backendReconnectTimeoutMs, shutdownSignal: this.shutdownController.signal });
    }
    const migration = new QqMigrationCoordinator({ store: this.migrationStore, readLegacySettings: options.readLegacySettings,
      legacy: options.migrationLegacy ?? options.router, secureStorage: options.secureStorage,
      prepareConfirmedMigration: options.prepareConfirmedMigration,
      legacyMachine: { userDataPath: options.userDataPath, appName: options.appName },
      ...this.factory, backendReconnectTimeoutMs: options.backendReconnectTimeoutMs, shutdownSignal: this.shutdownController.signal });
    this.installation = new QqInstallationController({ packages: this.packages, verificationContext: options.verificationContext, migration });
  }
  execute(command: QqModuleActionCommand): Promise<QqModuleActionResult> {
    if (this.closing) return Promise.resolve({ ok: false, error: "recovery-required" });
    if (this.operation) return Promise.resolve({ ok: false, error: "busy" });
    // Promise deferral installs the lock before any synchronous/reentrant port work.
    const operation = Promise.resolve().then(() => this.perform(command));
    this.operation = operation;
    void operation.finally(() => { if (this.operation === operation) this.operation = undefined; }).catch(() => {});
    return operation;
  }
  private recoveryRequired(): boolean { return getQqStartupMode(this.options.userDataPath) === "blocked"; }
  /** A completed first-setup rollback may offer a new explicit preview. It is
   * NOT permission to launch: confirmation still requires the host's all-driver proof. */
  private canRetryFirstSetup(): boolean {
    if (!this.options.lifecycle || this.options.router.getDriver() === "legacy"
      || (this.options.router.getDriver() === "module" && this.options.router.getStatus().phase === "running")) return false;
    try {
      const paths = qqLifecyclePaths(this.options.userDataPath);
      for (const forbidden of [paths.migration, paths.recovery, qqFirstSetupLockPath(paths.firstSetup), join(paths.firstSetup, "setup-lock")]) {
        try { lstatSync(forbidden); return false; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false; }
      }
      const adoption = new QqAdoptionIntentStore(this.options.userDataPath).read();
      const record = this.setupStore.read();
      if ((adoption && adoption.context.mode !== "new-install") || record?.phase !== "rolled-back") return false;
      this.factory.verifyCandidate(record.packageId);
      return true;
    } catch { return false; }
  }

  private cancelPending(): void {
    if (!this.pending) return;
    if (this.pending.kind === "setup") this.setup!.cancel({ previewId: this.pending.id });
    else if (this.pending.kind === "recovery" || this.pending.kind === "reconfigure") this.recovery!.cancel({ previewId: this.pending.id });
    else this.installation.cancel({ operationId: this.pending.id });
    this.pending = undefined;
  }
  private async perform(command: QqModuleActionCommand): Promise<QqModuleActionResult> {
    if (command.action === "read-diagnostics") return { ok: true, state: "diagnostics", diagnostics: readQqLifecycleDiagnostics(this.options.userDataPath) };
    if (command.action === "read-configuration" || command.action === "propose-configuration") return { ok: false, error: "unconfigured" };
    if (command.action === "status") {
      if (this.options.router.getDriver() === "module" && this.options.router.getStatus().phase === "running") return { ok: true, state: "committed" };
      // A durable disabled choice is not an absence proof or a restart permission.
      // Only report disabled for this session's successfully stopped operation.
      if (this.disabledThisSession) return { ok: true, state: "disabled" };
      if (this.canRetryFirstSetup()) return { ok: true, state: "setup-retry" };
      return { ok: true, state: this.recoveryRequired() ? "recovery-required" : "ready" };
    }
    if (command.action === "cancel") {
      if (this.pending?.id !== command.operationId) return { ok: false, error: "stale" };
      this.cancelPending(); return { ok: true, state: "cancelled" };
    }
    if (command.action === "preview-recovery" || command.action === "preview-reconfigure") {
      this.cancelPending();
      if (!this.recovery) return { ok: false, error: "unconfigured" };
      if (this.options.router.getDriver() === "legacy") return { ok: false, error: "recovery-required" };
      const preview = this.recovery.previewRecovery(command.action === "preview-recovery" ? "recover" : "reconfigure");
      this.pending = { kind: command.action === "preview-recovery" ? "recovery" : "reconfigure", id: preview.previewId, accountId: preview.accountId };
      return { ok: true, state: command.action, preview: { operationId: preview.previewId, packageId: preview.packageId, accountId: preview.accountId, configuration: preview.config,
        ...(command.action === "preview-reconfigure" ? { desiredEnabled: preview.desiredEnabled, changes: preview.changes } : {}) } };
    }
    if (command.action === "confirm-recovery" || command.action === "confirm-reconfigure") {
      const kind = command.action === "confirm-recovery" ? "recovery" : "reconfigure";
      if (!this.recovery || this.pending?.kind !== kind || this.pending.id !== command.operationId || this.pending.accountId !== command.accountId) return { ok: false, error: "stale" };
      this.pending = undefined;
      this.disabledThisSession = false;
      const result = await this.recovery.confirmRecovery({ previewId: command.operationId, accountId: command.accountId, userConfirmed: command.userConfirmed });
      this.disabledThisSession = result.outcome === "disabled";
      return { ok: true, state: result.outcome };
    }
    // Installation and first setup can never supersede an existing durable lifecycle
    // or a possibly live driver. Recovery is a separate explicit host operation.
    if (command.action.startsWith("preview-")) {
      this.cancelPending();
      if ((this.recoveryRequired() || this.options.router.getDriver() === "module")
        && !(command.action === "preview-setup" && this.canRetryFirstSetup())) return { ok: false, error: "recovery-required" };
    }
    switch (command.action) {
      case "preview-install": {
        const preview = this.installation.previewInstallation(this.options.candidate());
        this.pending = { kind: "install", id: preview.operationId };
        return { ok: true, state: "preview-install", preview: { operationId: preview.operationId, packageId: preview.packageId, version: preview.version } };
      }
      case "confirm-install": {
        if (this.recoveryRequired()) return { ok: false, error: "recovery-required" };
        if (this.pending?.kind !== "install" || this.pending.id !== command.operationId) return { ok: false, error: "stale" };
        this.pending = undefined;
        this.installation.confirmInstallation({ operationId: command.operationId, userConfirmed: command.userConfirmed });
        return { ok: true, state: "installed" };
      }
      case "preview-migration": {
        try {
          const preview = this.installation.previewMigration();
          this.pending = { kind: "migration", id: preview.previewId };
          return { ok: true, state: "preview-migration", preview: { operationId: preview.previewId, packageId: preview.targetPackageId, accountId: preview.accountId } };
        } catch (error) {
          // Only the bounded, known absent-credential condition is exposed;
          // underlying decryption errors and source details stay host-local.
          if (error instanceof QqMigrationError && error.code === "credential-required") return { ok: false, error: "credential-required" };
          throw error;
        }
      }
      case "confirm-migration": {
        if (this.pending?.kind !== "migration" || this.pending.id !== command.operationId) return { ok: false, error: "stale" };
        this.pending = undefined;
        try {
          const result = await this.installation.confirmMigration({ previewId: command.operationId, accountId: command.accountId, userConfirmed: command.userConfirmed });
          return { ok: true, state: result.outcome };
        } catch (error) {
          if (error instanceof QqMigrationError && error.code === "credential-required") return { ok: false, error: "credential-required" };
          throw error;
        }
      }
      case "preview-setup": {
        const selected = this.packages.getSelected();
        if (!selected) return { ok: false, error: "operation-failed" };
        let routePrepared = false;
        const retry = this.canRetryFirstSetup();
        this.setup = new QqFirstSetupCoordinator({ store: this.setupStore,
          readConfiguration: () => this.options.readFirstConfiguration(command.accountId),
          readCredential: this.options.readFirstCredential, secureStorage: this.options.secureStorage,
          verifyNoLegacyDriver: () => {
            if (!routePrepared) {
              routePrepared = true;
              return retry
                ? this.options.router.prepareReactivation(() => this.options.lifecycle!.verifyAllDriversStopped())
                : this.options.router.prepareFirstSetup(this.options.verifyNoLegacyDriver);
            }
            return retry ? this.options.lifecycle!.verifyNoOtherDrivers() : this.options.verifyNoLegacyDriver();
          }, ...this.factory,
          backendReconnectTimeoutMs: this.options.backendReconnectTimeoutMs, shutdownSignal: this.shutdownController.signal });
        const preview = this.setup.previewSetup(selected.packageId);
        this.pending = { kind: "setup", id: preview.previewId, accountId: preview.accountId, retry };
        return { ok: true, state: "preview-setup", preview: { operationId: preview.previewId, packageId: preview.packageId, accountId: preview.accountId, configuration: preview.config } };
      }
      case "confirm-setup": {
        if (this.pending?.kind !== "setup" || this.pending.id !== command.operationId || this.pending.accountId !== command.accountId) return { ok: false, error: "stale" };
        const setup = this.setup!;
        const retry = this.pending.retry;
        this.pending = undefined;
        if (retry && !this.canRetryFirstSetup()) { setup.cancel({ previewId: command.operationId }); return { ok: false, error: "recovery-required" }; }
        const result = await setup.confirmSetup({ previewId: command.operationId, accountId: command.accountId, userConfirmed: command.userConfirmed });
        return { ok: true, state: result.outcome };
      }
    }
  }
  /** Synchronously stop admission and cancel only the identity wait before
   * the production wrapper joins the confirmed transaction. */
  requestShutdown(): void {
    this.closing = true;
    this.shutdownController.abort();
  }
  /** Wait for the confirmed operation to settle/roll back before stopping the
   * single route. No late factory attach/start and no automatic operation replay. */
  async shutdown(): Promise<void> {
    this.requestShutdown();
    await this.operation?.catch(() => {});
    this.cancelPending();
    await this.options.router.shutdown();
  }
}
