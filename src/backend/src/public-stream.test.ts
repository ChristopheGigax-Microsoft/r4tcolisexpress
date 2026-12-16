import { once } from "node:events";
import express from "express";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicTracking } from "@r4t/contracts";
import { createPublicSnapshotHandler } from "./public-stream.js";

const trackingNumber = "2a747a07-3aaa-4b5b-8d9a-a5bbd3408632";
const snapshot: PublicTracking = { trackingNumber, state: "EnTransit",
  lastMilestone: { state: "EnTransit", recordedAt: "2026-12-15T10:00:00.000Z" },
  checkedAt: "2026-12-15T10:01:00.000Z", eta: null, remainingStops: null,
  nextAction: "Consultez le suivi.", forecastUnavailableReason: "Non disponible." };
const servers: Server[] = [];

async function listen(publicTracking: (id: string) => Promise<PublicTracking | null>, shutdownSignal?: AbortSignal) {
  const app = express();
  app.get("/:trackingNumber", createPublicSnapshotHandler({ publicTracking },
    { intervalMs: 1000, maxConnections: 1, ...(shutdownSignal ? { shutdownSignal } : {}) }));
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test listener.");
  return `http://127.0.0.1:${address.port}/${trackingNumber}`;
}

async function firstSnapshot(response: globalThis.Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing snapshot stream.");
  let text = "";
  while (!text.includes("event: snapshot")) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error("Stream ended before snapshot.");
    text += new TextDecoder().decode(chunk.value);
  }
  return { text, reader };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  })));
});

describe("public committed-state snapshot stream", () => {
  it("ends an active stream on shutdown and refuses reconnect without reading SQL", async () => {
    const shutdown = new AbortController();
    const publicTracking = vi.fn().mockResolvedValue(snapshot);
    const url = await listen(publicTracking, shutdown.signal);
    const { reader } = await firstSnapshot(await fetch(url));
    shutdown.abort();
    expect((await reader.read()).done).toBe(true);
    expect((await fetch(url)).status).toBe(503);
    expect(publicTracking).toHaveBeenCalledTimes(1);
  });
  it("allowlists data and bounds concurrent SQL readers", async () => {
    const publicTracking = vi.fn().mockResolvedValue(Object.assign({}, snapshot, {
      recipientAddress: "Never publish", internalComment: "Private",
      remainingStops: 4, activeDelay: true, eta: {
        earliestAt: "2026-12-15T10:20:00.000Z", latestAt: "2026-12-15T10:30:00.000Z",
        driverName: "Private",
      },
    }));
    const url = await listen(publicTracking);
    const stream = await firstSnapshot(await fetch(url));
    expect(stream.text).toContain('"remainingStops":4');
    expect(stream.text).toContain('"activeDelay":true');
    expect(stream.text).toContain('"earliestAt":"2026-12-15T10:20:00.000Z"');
    expect(stream.text).not.toMatch(/Never publish|Private|recipientAddress|internalComment|^id:/m);
    expect((await fetch(url)).status).toBe(503);
    expect(publicTracking).toHaveBeenCalledTimes(1);
    await stream.reader.cancel();
  });

  it("signals SQL failure and rereads the full current snapshot on reconnect regardless of cursor", async () => {
    const publicTracking = vi.fn()
      .mockResolvedValueOnce(snapshot).mockRejectedValueOnce(new Error("SQL unavailable"))
      .mockResolvedValue({ ...snapshot, state: "Livre" });
    const url = await listen(publicTracking);
    const interrupted = await (await fetch(url)).text();
    expect(interrupted).toContain("event: unavailable");
    const resumed = await firstSnapshot(await fetch(url, { headers: { "Last-Event-ID": "99999999999999" } }));
    expect(resumed.text).toContain('"state":"Livre"');
    expect(publicTracking).toHaveBeenCalledTimes(3);
    await resumed.reader.cancel();
  });
});
