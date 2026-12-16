import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { HttpProblem } from "./app.js";
import { randomInt } from "node:crypto";
import type { SqlReader } from "./database.js";

const endpoint = "https://func-dev-fc-r4t-clxp-9a80.azurewebsites.net/api/events";
const maxBytes = 1_048_576;
const eventSchema = z.object({
  name: z.string().optional(),
  date: z.string().optional(),
  description: z.string().optional(),
});
const eventsSchema = z.array(eventSchema).max(10_000);
const assistanceDriver = z.object({
  id: z.string().regex(/^[1-9]\d*$/),
  firstName: z.string(),
  lastName: z.string(),
  phone: z.string().nullable(),
});

async function readBounded(response: Response): Promise<string> {
  if (!response.body) throw new Error("Missing response body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let content = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new Error("Response too large");
      }
      content += decoder.decode(value, { stream: true });
    }
    return content + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

/** Requests the organizer's recent events without exposing its key or response on errors. */
export function createSystemEventsRouter(
  apiKey: string | undefined, database: SqlReader, fetchEvents: typeof fetch = fetch,
) {
  const router = Router();
  router.get("/system-events/assistance", async (_request, response) => {
    const drivers = z.array(assistanceDriver).max(2).parse(await database.query(`
      SELECT TOP (2) CONVERT(varchar(20), Id) AS id,
        C04 AS firstName, C02 AS lastName, C05 AS phone
      FROM dbo.Chauffeurs WHERE C07 = 1 ORDER BY NEWID()`));
    const driver = drivers[0] ?? null;
    const nearbyDriver = drivers[1] ?? null;
    const distanceKm = nearbyDriver ? randomInt(20, 151) / 10 : null;
    response.json({
      simulated: true, driver, nearbyDriver,
      distanceKm,
      travelMinutes: distanceKm === null ? null : Math.max(5, Math.ceil(distanceKm * 2)),
    });
  });
  const limit = rateLimit({
    windowMs: 60_000, limit: 6, keyGenerator: () => "system-events",
    standardHeaders: "draft-8", legacyHeaders: false,
    handler: (_request, _response, next) => next(new HttpProblem(
      429, "EVENTS_RATE_LIMITED", "Trop de consultations des événements. Réessayez dans une minute.",
    )),
  });
  router.get("/system-events", limit, async (_request, response) => {
    if (!apiKey) throw new HttpProblem(503, "EVENTS_NOT_CONFIGURED",
      "Le service des événements n’est pas configuré.");
    let upstream: Response;
    try {
      upstream = await fetchEvents(endpoint, {
        headers: { "x-functions-key": apiKey, Accept: "application/json" },
        redirect: "error", signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new HttpProblem(503, "EVENTS_UNAVAILABLE", "Le service des événements est indisponible.");
    }
    if (upstream.status === 401 || upstream.status === 403) {
      throw new HttpProblem(503, "EVENTS_ACCESS_REFUSED", "L’accès au service des événements a été refusé.");
    }
    if (!upstream.ok) throw new HttpProblem(503, "EVENTS_UNAVAILABLE",
      "Le service des événements est indisponible.");
    let items: z.infer<typeof eventsSchema>;
    try {
      items = eventsSchema.parse(JSON.parse(await readBounded(upstream)) as unknown);
    } catch {
      throw new HttpProblem(502, "EVENTS_INVALID_RESPONSE",
        "La réponse du service des événements est invalide ou trop volumineuse.");
    }
    response.json({ items, checkedAt: new Date().toISOString() });
  });
  return router;
}
