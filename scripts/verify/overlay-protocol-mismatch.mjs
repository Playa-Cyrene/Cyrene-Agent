#!/usr/bin/env node
/**
 * Verify both native hosts reject malformed handshakes and fully close after a
 * protocol mismatch. Requires a live Wayland session so the hosts can connect.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const requestedHost = process.argv[2];
const hosts = requestedHost
  ? [path.resolve(requestedHost)]
  : ["cyrene-overlay-host", "cyrene-overlay-fullscreen"]
    .map((name) => path.resolve("resources/bin/linux", name));
const TIMEOUT_MS = 5000;

function failHost(host, mode) {
  return new Promise((resolve, reject) => {
    const socketPath = path.join(
      os.tmpdir(),
      `cyrene-${mode}-${process.pid}-${path.basename(host)}.sock`,
    );
    try { fs.unlinkSync(socketPath); } catch {}

    let child = null;
    let socket = null;
    let errorCount = 0;
    let socketClosed = false;
    let childClosed = false;
    let stderr = "";
    let settled = false;

    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      if (child?.exitCode === null) child.kill("SIGKILL");
      server.close();
      try { fs.unlinkSync(socketPath); } catch {}
      if (error) reject(error);
      else resolve();
    };

    const maybeDone = () => {
      if (errorCount !== 1 || !socketClosed || !childClosed) return;
      if (!child || child.exitCode !== 0) {
        finish(new Error(`${host} exited with ${child?.exitCode ?? child?.signalCode}: ${stderr}`));
        return;
      }
      finish();
    };

    const server = net.createServer((connection) => {
      socket = connection;
      let buffer = "";
      connection.setEncoding("utf8");
      connection.on("data", (chunk) => {
        buffer += chunk;
        let newline;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (!line) continue;
          let event;
          try { event = JSON.parse(line); } catch { continue; }
          if (event.type === "ready") {
            if (mode === "missing") {
              connection.write(JSON.stringify({
                type: "init", width: 400, height: 500, x: 0, y: 0, scale: 1,
              }) + "\n");
            } else {
              const mismatch = JSON.stringify({
                type: "init", protocol: 99, width: 400, height: 500, x: 0, y: 0, scale: 1,
              }) + "\n";
              // A host must close after the first mismatch, not process this repeat.
              connection.write(mismatch);
              connection.write(mismatch);
            }
          }
          if (event.type === "error") {
            errorCount += 1;
            const expected = mode === "missing" ? "SOCKET_READ_FAILED" : "PROTOCOL_MISMATCH";
            if (event.code !== expected) {
              finish(new Error(`${host} returned ${event.code}: ${event.message}`));
            }
          }
        }
      });
      connection.on("close", () => {
        socketClosed = true;
        maybeDone();
      });
      connection.on("error", (error) => {
        // The host may close with an RST after its final error line; the close
        // and child-exit checks below still prove the complete shutdown.
        if (error.code !== "ECONNRESET") finish(error);
      });
    });

    const timer = setTimeout(() => {
      finish(new Error(
        `${host} (${mode}) did not send one error, close the socket and exit: `
        + `errors=${errorCount} socketClosed=${socketClosed} childClosed=${childClosed} `
        + `childExit=${child?.exitCode ?? child?.signalCode ?? "running"} stderr=${stderr}`,
      ));
    }, TIMEOUT_MS);

    server.listen(socketPath, () => {
      child = spawn(host, ["--socket", socketPath], { stdio: ["ignore", "ignore", "pipe"] });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      child.once("error", (error) => finish(error));
      child.once("exit", (code, signal) => {
        childClosed = true;
        if (code !== 0) {
          finish(new Error(`${host} exited with code=${code} signal=${signal}: ${stderr}`));
        } else {
          maybeDone();
        }
      });
    });
    server.once("error", (error) => finish(error));
  });
}

try {
  for (const host of hosts) {
    await failHost(host, "mismatch");
    await failHost(host, "missing");
    console.log(`[overlay-protocol] passed: ${path.basename(host)} rejects mismatched and incomplete handshakes, then closes`);
  }
} catch (error) {
  console.error("[overlay-protocol] failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
