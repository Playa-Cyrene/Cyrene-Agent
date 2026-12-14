import { describe, expect, it } from "vitest";
import {
  encodeControl,
  encodeDmabufFrameHeader,
  frameStride,
  parseHostEvent,
  pointerButtonName,
} from "./protocol";

describe("pet overlay protocol", () => {
  it("encodes control messages as one JSON line", () => {
    const encoded = encodeControl({ type: "move", x: 12, y: 34, output: "DP-2" }).toString("utf8");
    expect(encoded.endsWith("\n")).toBe(true);
    expect(JSON.parse(encoded)).toEqual({ type: "move", x: 12, y: 34, output: "DP-2" });
  });

  it("parses host events and rejects malformed lines", () => {
    expect(parseHostEvent('{"type":"ready","protocol":2,"version":"0.2.1","width":400,"height":500,"output":null,"scale":1,"dmabuf":true}'))
      .toEqual({ type: "ready", protocol: 2, version: "0.2.1", width: 400, height: 500, output: null, scale: 1, dmabuf: true });
    expect(parseHostEvent("")).toBeNull();
    expect(parseHostEvent("not json")).toBeNull();
    expect(parseHostEvent('{"type":42}')).toBeNull();
  });

  it("parses DMA-BUF rejection reasons", () => {
    expect(parseHostEvent(
      '{"type":"frame_ack","seq":7,"mode":"dmabuf","accepted":false,"reason":"import_failed"}',
    )).toEqual({
      type: "frame_ack",
      seq: 7,
      mode: "dmabuf",
      accepted: false,
      reason: "import_failed",
    });
  });

  it("parses axis deltas", () => {
    expect(parseHostEvent(
      '{"type":"pointer","event":"axis","x":12,"y":34,"delta_x":0,"delta_y":15}',
    )).toEqual({
      type: "pointer",
      event: "axis",
      x: 12,
      y: 34,
      delta_x: 0,
      delta_y: 15,
    });
  });

  it("validates frame stride", () => {
    expect(frameStride(400 * 500 * 4, 400, 500)).toBe(1600);
    expect(frameStride(400 * 500 * 4 - 1, 400, 500)).toBeNull();
    expect(frameStride(100, 400, 500)).toBeNull();
    expect(frameStride(400 * 500 * 4, 0, 500)).toBeNull();
  });

  it("encodes one self-contained DMA-BUF seqpacket header", () => {
    const encoded = encodeDmabufFrameHeader({
      type: "frame_dmabuf", seq: 7, width: 400, height: 500,
      pixelFormat: "argb8888", modifier: "0",
      planes: [{ offset: 0, stride: 1600, size: 800_000 }],
      timestampUs: 123, dirtyRect: { x: 1, y: 2, width: 30, height: 40 },
    });
    expect(encoded.toString("utf8").endsWith("\n")).toBe(true);
    expect(JSON.parse(encoded)).toMatchObject({ type: "frame_dmabuf", seq: 7, modifier: "0" });
  });

  it("maps Linux input button codes", () => {
    expect(pointerButtonName(0x110)).toBe("left");
    expect(pointerButtonName(0x111)).toBe("right");
    expect(pointerButtonName(0x112)).toBe("middle");
    expect(pointerButtonName(0x999)).toBeNull();
  });
});
