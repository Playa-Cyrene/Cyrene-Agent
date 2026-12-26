import type { QqApiSupport, QqApiVersion } from "./types";
import { isBoundedJson, strictObject } from "./validation";

/** 保留既有签名包兼容门槛，不将运行时升级等同于安装/正式发行授权。 */
export const QQ_API_SUPPORT: Readonly<QqApiSupport> = Object.freeze({ major: 1, minMinor: 0, maxMinor: 0 });
/** Wire negotiation is separate from the unchanged package installation admission floor. */
export const QQ_RUNTIME_API_SUPPORT: Readonly<QqApiSupport> = Object.freeze({ major: 1, minMinor: 0, maxMinor: 1 });
export function validateApiSupport(value: unknown): value is QqApiSupport {
  const versionNumber = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 65535;
  if (!isBoundedJson(value) || !strictObject(value, { major: versionNumber, minMinor: versionNumber, maxMinor: versionNumber })) return false;
  const support = value as QqApiSupport;
  return support.major > 0 && support.minMinor <= support.maxMinor;
}
export type QqApiNegotiation = { ok: true; version: QqApiVersion } | { ok: false; reason: "malformed" | "major-mismatch" | "minor-mismatch" };
/** Pick highest mutually supported minor; never coerce strings or default a missing version. */
export function negotiateQqApi(host: unknown, module: unknown): QqApiNegotiation {
  if (!validateApiSupport(host) || !validateApiSupport(module)) return { ok: false, reason: "malformed" };
  if (host.major !== module.major) return { ok: false, reason: "major-mismatch" };
  const minor = Math.min(host.maxMinor, module.maxMinor);
  if (minor < Math.max(host.minMinor, module.minMinor)) return { ok: false, reason: "minor-mismatch" };
  return { ok: true, version: { major: host.major, minor } };
}
