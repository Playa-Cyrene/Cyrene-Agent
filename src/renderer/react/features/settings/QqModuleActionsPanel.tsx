import { QqModuleDiagnosticsPanel } from "./QqModuleDiagnosticsPanel";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Input, Space } from "antd";
import type { QqModuleActionCommand, QqModuleActionResult } from "../../../../shared/qq-module-actions";
import { QqModuleConfigurationEditor } from "./QqModuleConfigurationEditor";
import { useTranslation } from "../../i18n";
import { createQqModuleInitialReader, runQqModuleAction } from "./qq-module-initial-read";
type Preview = Extract<QqModuleActionResult, { preview: unknown }>;
export function QqModuleActionsPanel({ action, onBusy, onReady }: {
  action: (command: QqModuleActionCommand) => Promise<QqModuleActionResult>;
  onBusy: (busy: boolean) => void; onReady: (ready: boolean) => void;
}) {
  const [readInitial] = useState(createQqModuleInitialReader);
  const { t } = useTranslation(); const key = "settingsPage.channels.qqModule.actions";
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [result, setResult] = useState(""), [account, setAccount] = useState("");
  const [editingAction, setEditingAction] = useState<typeof action>();
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState("ready");
  const [canMigrate, setCanMigrate] = useState(true);
  const [canConfigure, setCanConfigure] = useState(true);
  const [preview, setPreview] = useState<Preview>();
  const alive = useRef(false), pending = useRef<Preview | undefined>(undefined), locked = useRef(false), generation = useRef(0);
  const statusRetryTimer = useRef<number | undefined>(undefined);
  const invoke = useCallback((command: QqModuleActionCommand) => runQqModuleAction(action, command), [action]);
  const cancelQuietly = (p?: Preview) => { if (p) void invoke({ action: "cancel", operationId: p.preview.operationId }).catch(() => {}); };
  const refreshStatus = (gen: number, initial: boolean, busyRetries = 0) => {
    if (initial) setReady(false);
    setLoading(true);
    if (initial) onReady(false);
    const isCurrent = () => alive.current && gen === generation.current;
    void readInitial(action, "status").then(r => {
      if (!isCurrent()) return;
      if (!initial && r && !r.ok && r.error === "busy") {
        // Keep the last trusted capabilities; a completed lifecycle transition
        // may briefly contend with another host action before status is available.
        if (busyRetries > 0) {
          statusRetryTimer.current = window.setTimeout(() => {
            statusRetryTimer.current = undefined;
            if (isCurrent()) refreshStatus(gen, false, busyRetries - 1);
          }, 100);
        } else setLoading(false);
        return;
      }
      setLoading(false);
      if (!r || typeof r.ok !== "boolean") { setReady(false); setResult("failed"); onReady(false); return; }
      const available = r.ok && ["ready", "setup-retry", "committed", "recovery-required", "disabled"].includes(r.state);
      setReady(available); onReady(available);
      if (available && r.ok) {
        setMode(r.state);
        setCanMigrate(r.state === "ready" && r.canMigrate !== false);
        setCanConfigure(r.state !== "ready" || r.canConfigure !== false);
        if (initial && r.state !== "ready") setResult(r.state === "setup-retry" ? "rolled-back" : r.state);
        return;
      }
      if (!initial || !(r.ok === false && r.error === "unconfigured")) setResult("failed");
    }, () => {
      if (!isCurrent()) return;
      setLoading(false); setReady(false); setResult("failed"); onReady(false);
    });
  };
  useEffect(() => {
    alive.current = true; const gen = ++generation.current;
    locked.current = false; setBusy(false); setEditingAction(undefined); setPreview(undefined); setAccount(""); setResult("");
    refreshStatus(gen, true);
    return () => { alive.current = false; generation.current++; if (statusRetryTimer.current !== undefined) window.clearTimeout(statusRetryTimer.current); statusRetryTimer.current = undefined; cancelQuietly(pending.current); pending.current = undefined; onBusy(false); onReady(false); };
  }, [action]);
  const run = async (command: QqModuleActionCommand) => {
    if (locked.current || !ready || loading) return;
    locked.current = true; setBusy(true); onBusy(true); setResult(""); const gen = generation.current;
    // A confirm consumes consent; closing elsewhere must not pretend to cancel it.
    if (command.action.startsWith("confirm-") || command.action === "cancel") { pending.current = undefined; setPreview(undefined); }
    try {
      const r = await invoke(command);
      if (!alive.current || gen !== generation.current) { if (r.ok && "preview" in r) cancelQuietly(r); return; }
      if (!r.ok) {
        setResult(r.error === "recovery-required" || r.error === "credential-required" ? r.error : "failed");
        if (r.error === "unauthorized") { setReady(false); onReady(false); }
        else refreshStatus(gen, false);
        return;
      }
      if ("preview" in r) {
        if (!r.preview.operationId || !/^pkg-[a-f0-9]{64}$/.test(r.preview.packageId)
          || (r.state !== "preview-install" && !/^\d+$/.test(r.preview.accountId ?? ""))
          || (r.state === "preview-reconfigure" && (typeof r.preview.desiredEnabled !== "boolean" || !Array.isArray(r.preview.changes)
            || !r.preview.changes.every(change => ["allowlist", "enabled", "account", "credential", "listen", "configuration"].includes(change))))) { setResult("failed"); return; }
        pending.current = r; setPreview(r); setAccount("");
      } else {
        setResult(r.state);
        if (["committed", "recovery-required", "disabled"].includes(r.state)) { setMode(r.state); onReady(true); }
        // Lifecycle transitions change which route the host owns (notably legacy
        // -> managed QQ). Refresh capability grants before enabling controls.
        if (["committed", "recovery-required", "disabled", "rolled-back"].includes(r.state)) refreshStatus(gen, false, 3);
      }
    } catch { if (alive.current && gen === generation.current) setResult("failed"); }
    finally { if (alive.current && gen === generation.current) { locked.current = false; setBusy(false); onBusy(false); } }
  };
  if (!ready && !result) return null;
  const confirm = () => {
    if (!preview) return;
    const operationId = preview.preview.operationId;
    if (preview.state === "preview-install") void run({ action: "confirm-install", operationId, userConfirmed: true });
    else void run({ action: preview.state === "preview-migration" ? "confirm-migration" : preview.state === "preview-recovery" ? "confirm-recovery" : preview.state === "preview-reconfigure" ? "confirm-reconfigure" : "confirm-setup", operationId, accountId: account, userConfirmed: true });
  };
  const closeEditor = () => {
    setEditingAction(undefined);
    refreshStatus(generation.current, false);
  };
  if (editingAction === action) return <QqModuleConfigurationEditor action={action} onBusy={onBusy} onClose={closeEditor} onSaved={() => setResult("configuration-saved")} />;
  return <div aria-label={t(`${key}.title`)}>
    <p>{t(`${key}.separation`)}</p>
    {result && <Alert role="status" type={result === "committed" || result === "installed" ? "success" : "warning"} title={result === "credential-required" ? t("settingsPage.channels.qqModule.tokenRequired") : t(`${key}.${["installed", "committed", "cancelled", "rolled-back", "recovery-required", "disabled", "configuration-saved"].includes(result) ? result : "failed"}`)} />}
    <QqModuleDiagnosticsPanel action={invoke} disabled={busy || loading} onBusy={value => { locked.current = value; setBusy(value); onBusy(value); }} />
    {preview ? <>
      <p>{t(`${key}.${preview.state}`)} {preview.preview.version ?? ""}</p>
      {preview.state === "preview-reconfigure" && <><p>{t(`${key}.${preview.preview.desiredEnabled ? "willEnable" : "willDisable"}`)}</p><ul>{preview.preview.changes?.map(change => <li key={change}>{t(`${key}.change-${change}`)}</li>)}</ul></>}
      {preview.preview.configuration && <section aria-label={t(`${key}.configurationSnapshot`)}>
        <p>{t(`${key}.configurationSnapshot`)}</p>
        <pre style={{ maxHeight: 240, overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify({
          configRevision: preview.preview.configuration.configRevision,
          expectedSelfId: preview.preview.configuration.expectedSelfId,
          listen: { host: preview.preview.configuration.listen.host, port: preview.preview.configuration.listen.port },
          allowedPrivateUserIds: preview.preview.configuration.allowedPrivateUserIds,
          allowedGroupIds: preview.preview.configuration.allowedGroupIds,
          groupRequireMention: preview.preview.configuration.groupRequireMention,
        }, null, 2)}</pre>
      </section>}
      {preview.preview.accountId && <><p>{t(`${key}.accountConfirm`)} {preview.preview.accountId}</p><Input aria-label={t(`${key}.accountConfirm`)} value={account} disabled={busy || loading} onChange={e => setAccount(e.target.value)} /></>}
      <Space><Button disabled={busy || (preview.state !== "preview-install" && account !== preview.preview.accountId)} onClick={confirm}>{t(`${key}.confirm`)}</Button>
      <Button disabled={busy || loading} onClick={() => void run({ action: "cancel", operationId: preview.preview.operationId })}>{t(`${key}.cancel`)}</Button></Space>
    </> : ready && <Space orientation="vertical">
      {canConfigure && <Button disabled={busy || loading} onClick={() => setEditingAction(() => action)}>{t(`${key}.editConfiguration`)}</Button>}
      {mode === "recovery-required" && <Button disabled={busy || loading} onClick={() => void run({ action: "preview-recovery" })}>{t(`${key}.recover`)}</Button>}
      {["committed", "disabled", "recovery-required"].includes(mode) && <Button disabled={busy || loading} onClick={() => void run({ action: "preview-reconfigure" })}>{t(`${key}.reconfigure`)}</Button>}
      {(mode === "ready" || mode === "setup-retry") && <>
      {mode === "ready" && <Button disabled={busy || loading} onClick={() => void run({ action: "preview-install" })}>{t(`${key}.install`)}</Button>}
      {mode === "ready" && canMigrate && <Button disabled={busy || loading} onClick={() => void run({ action: "preview-migration" })}>{t(`${key}.migrate`)}</Button>}
      {canConfigure && <>
      <Input aria-label={t(`${key}.account`)} placeholder={t(`${key}.account`)} value={account} disabled={busy || loading} onChange={e => setAccount(e.target.value)} />
      <Button disabled={busy || loading || !/^\d+$/.test(account)} onClick={() => void run({ action: "preview-setup", accountId: account })}>{t(`${key}.setup`)}</Button></>}
      </>}
    </Space>}
  </div>;
}
