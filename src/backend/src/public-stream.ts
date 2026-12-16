import { setTimeout as delay } from "node:timers/promises";
import type { RequestHandler } from "express";
import { z } from "zod";
import type { PublicTracking } from "@r4t/contracts";
import type { CockpitReader } from "./repository.js";

/** Copies only the explicit public projection, including the shape of nested fields. */
export function publicSnapshot(tracking: PublicTracking): PublicTracking {
  return {
    trackingNumber: tracking.trackingNumber, state: tracking.state,
    lastMilestone: tracking.lastMilestone ? {
      state: tracking.lastMilestone.state, recordedAt: tracking.lastMilestone.recordedAt,
    } : null,
    checkedAt: tracking.checkedAt, eta: tracking.eta ? {
      earliestAt: tracking.eta.earliestAt, latestAt: tracking.eta.latestAt,
    } : null,
    remainingStops: tracking.remainingStops,
    ...(tracking.activeDelay !== undefined ? { activeDelay: tracking.activeDelay } : {}),
    ...(tracking.deliveryConfirmed !== undefined ? { deliveryConfirmed: tracking.deliveryConfirmed } : {}),
    forecastUnavailableReason: tracking.forecastUnavailableReason, nextAction: tracking.nextAction,
  };
}

/** Repeated committed SQL snapshots, not an event journal. Every reconnect rereads SQL. */
export function createPublicSnapshotHandler(
  reader: Pick<CockpitReader, "publicTracking">,
  options: { intervalMs?: number; maxConnections?: number; shutdownSignal?: AbortSignal } = {},
): RequestHandler {
  const intervalMs = z.number().int().min(1000).max(30_000).parse(options.intervalMs ?? 2000);
  const maxConnections = z.number().int().positive().max(25).parse(options.maxConnections ?? 6);
  let connections = 0;
  return async (request, response, next) => {
    const parsed = z.uuid().safeParse(request.params.trackingNumber);
    if (!parsed.success) { next(parsed.error); return; }
    if (options.shutdownSignal?.aborted || connections >= maxConnections) {
      response.status(503).set("Retry-After", "5").json({ error: {
        code: "STREAM_CAPACITY", message: "Actualisation occupée. Réessayez plus tard.",
        requestId: String(response.locals.requestId),
      } });
      return;
    }
    connections++;
    const controller = new AbortController();
    const close = () => controller.abort();
    response.once("close", close);
    response.once("error", close);
    options.shutdownSignal?.addEventListener("abort", close, { once: true });
    const send = (tracking: PublicTracking) =>
      response.write(`event: snapshot\ndata: ${JSON.stringify(publicSnapshot(tracking))}\n\n`);
    try {
      let tracking = await reader.publicTracking(parsed.data);
      if (controller.signal.aborted) return;
      if (!tracking) {
        response.status(404).json({ error: { code: "NOT_FOUND",
          message: "Aucun colis trouvé pour ce numéro.", requestId: String(response.locals.requestId) } });
        return;
      }
      response.set({
        "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store",
        Connection: "keep-alive", "X-Accel-Buffering": "no",
      });
      response.flushHeaders();
      response.write("retry: 5000\n\n");
      while (!controller.signal.aborted) {
        if (!send(tracking)) {
          // A slow connection is closed, not allowed to accumulate snapshots in memory.
          break;
        }
        await delay(intervalMs, undefined, { signal: controller.signal });
        if (controller.signal.aborted) break;
        const fresh = await reader.publicTracking(parsed.data);
        if (!fresh) throw new Error("Tracked resource no longer available.");
        tracking = fresh;
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        if (!response.headersSent) { next(error); return; }
        console.error(JSON.stringify({ event: "snapshot_stream_failed",
          requestId: String(response.locals.requestId) }));
        response.write('event: unavailable\ndata: {"message":"Actualisation interrompue. Reconnexion nécessaire."}\n\n');
      }
    } finally {
      controller.abort();
      response.off("close", close);
      response.off("error", close);
      options.shutdownSignal?.removeEventListener("abort", close);
      connections--;
      if (response.headersSent && !response.writableEnded) response.end();
      else if (options.shutdownSignal?.aborted && !response.destroyed && !response.headersSent) {
        response.status(503).set("Retry-After", "5").end();
      }
    }
  };
}
