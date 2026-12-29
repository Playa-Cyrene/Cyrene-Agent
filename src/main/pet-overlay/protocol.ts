/**
 * Wire protocol between the Electron main process and the native Wayland
 * overlay host.
 *
 * Frames are sent as a JSON header line followed by exactly
 * `stride * height` bytes of premultiplied BGRA data (the same layout
 * Electron's `NativeImage.toBitmap()` returns on Linux, and the same layout
 * Wayland's `WL_SHM_FORMAT_ARGB8888` expects on little-endian machines).
 */

export const PROTOCOL_VERSION = 2;
export const OVERLAY_HOST_VERSION = "0.2.1";

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InitMessage {
  type: "init";
  protocol: number;
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  output?: string;
  namespace?: string;
  layer?: "top" | "overlay" | "bottom";
  /** Request the protocol-v2 SCM_RIGHTS DMA-BUF path. */
  dmabuf?: boolean;
}

export interface ResizeMessage {
  type: "size";
  width: number;
  height: number;
}

export interface MoveMessage {
  type: "move";
  x: number;
  y: number;
  /** Optional target output; when it changes, the host migrates the layer surface. */
  output?: string;
}

export interface ShowMessage {
  type: "show";
}

export interface HideMessage {
  type: "hide";
}

export interface InteractiveMessage {
  type: "interactive";
  interactive: boolean;
}

export interface LayerMessage {
  type: "layer";
  layer: "top" | "overlay" | "bottom";
}

export interface QuitMessage {
  type: "quit";
}

export interface CursorMessage {
  type: "cursor";
  cursor: string;
}

export type ControlMessage =
  | InitMessage
  | ResizeMessage
  | MoveMessage
  | ShowMessage
  | HideMessage
  | InteractiveMessage
  | LayerMessage
  | CursorMessage
  | QuitMessage;

export interface FrameHeader {
  type: "frame";
  seq: number;
  width: number;
  height: number;
  stride: number;
}

export interface DmabufPlane {
  offset: number;
  stride: number;
  size: number;
}

/** One frame header carried by a single SOCK_SEQPACKET message. */
export interface DmabufFrameHeader {
  type: "frame_dmabuf";
  seq: number;
  width: number;
  height: number;
  pixelFormat: "argb8888";
  modifier: string;
  planes: [DmabufPlane];
  timestampUs: number;
  dirtyRect: Rectangle;
  captureUpdateRect?: Rectangle;
}

export interface ReadyEvent {
  type: "ready";
  protocol: number;
  version: string;
  width: number;
  height: number;
  output: string | null;
  scale: number;
  /** True when requested DMA-BUF import and compositor feedback are available. */
  dmabuf: boolean;
}

export type PointerEventName =
  | "enter"
  | "leave"
  | "motion"
  | "down"
  | "up"
  | "cancel"
  | "axis";

export interface PointerEvent {
  type: "pointer";
  event: PointerEventName;
  x: number;
  y: number;
  button?: number;
  time?: number;
  delta_x?: number;
  delta_y?: number;
}

export type DragPhase = "start" | "move" | "end";

export interface DragEvent {
  type: "drag";
  phase: DragPhase;
  x: number;
  y: number;
}

export interface PositionEvent {
  type: "position";
  x: number;
  y: number;
  output?: string | null;
  output_x?: number;
  output_y?: number;
  scale?: number;
}

export type DmabufRejectReason =
  | "dmabuf_unavailable"
  | "surface_hidden"
  | "surface_not_configured"
  | "surface_replaced"
  | "size_mismatch"
  | "invalid_modifier"
  | "unsupported_modifier"
  | "invalid_plane"
  | "map_failed"
  | "params_failed"
  | "import_failed"
  | "stale"
  | "channel_failed"
  | "local_incompatible"
  | "feedback_timeout"
  | "ack_timeout"
  | "renderer_failed"
  | "acquire_sync_unavailable"
  | "acquire_sync_timeout";

export interface ErrorEvent {
  type: "error";
  code: string;
  message: string;
}

export interface LogEvent {
  type: "log";
  message: string;
}

export type HostEvent =
  | ReadyEvent
  | {
      type: "frame_ack";
      seq: number;
      mode: "shm" | "dmabuf";
      accepted: boolean;
      reason?: DmabufRejectReason;
    }
  | PointerEvent
  | DragEvent
  | PositionEvent
  | ErrorEvent
  | LogEvent;

export function encodeControl(message: ControlMessage): Buffer {
  return Buffer.from(`${JSON.stringify(message)}\n`, "utf8");
}

export function encodeFrameHeader(
  seq: number,
  width: number,
  height: number,
  stride: number,
): Buffer {
  const header: FrameHeader = { type: "frame", seq, width, height, stride };
  return Buffer.from(`${JSON.stringify(header)}\n`, "utf8");
}

export function encodeDmabufFrameHeader(header: DmabufFrameHeader): Buffer {
  return Buffer.from(`${JSON.stringify(header)}\n`, "utf8");
}

export function parseHostEvent(line: string): HostEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as HostEvent;
    return typeof parsed === "object" && parsed !== null && typeof parsed.type === "string"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/**
 * Electron reports premultiplied BGRA on Linux. Validate the bitmap before it
 * hits the host so a malformed frame can never make the native process
 * allocate an unexpected amount of memory.
 */
export function frameStride(bitmapLength: number, width: number, height: number): number | null {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0) return null;
  if (bitmapLength % height !== 0) return null;
  const stride = bitmapLength / height;
  if (!Number.isInteger(stride) || stride < width * 4) return null;
  if (stride > width * 4 * 8) return null;
  return stride;
}

export function pointerButtonName(button: number | undefined): "left" | "middle" | "right" | null {
  switch (button) {
    case 0x110:
      return "left";
    case 0x111:
      return "right";
    case 0x112:
      return "middle";
    default:
      return null;
  }
}
