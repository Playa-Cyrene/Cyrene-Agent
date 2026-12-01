import { closeSync } from "node:fs";

interface NativeDmabufBridge {
  createSocketPair(): { localFd: number; remoteFd: number };
  sendFd(socketFd: number, header: Buffer, fd?: number): number;
}

export interface DmabufFdChannel {
  readonly receiverFd: number;
  send(header: Buffer, fd?: number): boolean;
  close(): void;
  closeReceiverAfterSpawn(): void;
}

/**
 * Owns the parent side of the SOCK_SEQPACKET channel used for SCM_RIGHTS.
 *
 * The native addon is deliberately tiny: it creates the socket pair and sends
 * one JSON header plus one DMA-BUF fd per message. It never knows Electron
 * texture lifecycle or Wayland semantics.
 */
export function openDmabufFdChannel(addonPath: string): DmabufFdChannel {
  const bridge = require(addonPath) as Partial<NativeDmabufBridge>;
  if (
    typeof bridge.createSocketPair !== "function"
    || typeof bridge.sendFd !== "function"
  ) {
    throw new Error(`DMA-BUF bridge is missing required exports: ${addonPath}`);
  }

  const { localFd: senderFd, remoteFd: receiverFd } = bridge.createSocketPair();
  if (
    !Number.isInteger(senderFd)
    || !Number.isInteger(receiverFd)
    || senderFd < 0
    || receiverFd < 0
  ) {
    if (Number.isInteger(senderFd) && senderFd >= 0) closeSync(senderFd);
    if (Number.isInteger(receiverFd) && receiverFd >= 0) closeSync(receiverFd);
    throw new Error("DMA-BUF bridge returned invalid socket descriptors");
  }

  let senderOpen = true;
  let receiverOpen = true;
  const closeFd = (fd: number): void => {
    try {
      closeSync(fd);
    } catch {
      // Closing an already inherited/closed descriptor is harmless here.
    }
  };

  return {
    receiverFd,
    send(header: Buffer, fd?: number): boolean {
      if (!senderOpen) return false;
      return fd === undefined
        ? bridge.sendFd!(senderFd, header) > 0
        : bridge.sendFd!(senderFd, header, fd) > 0;
    },
    close(): void {
      if (senderOpen) {
        senderOpen = false;
        closeFd(senderFd);
      }
      if (receiverOpen) {
        receiverOpen = false;
        closeFd(receiverFd);
      }
    },
    closeReceiverAfterSpawn(): void {
      if (!receiverOpen) return;
      receiverOpen = false;
      closeFd(receiverFd);
    },
  };
}
