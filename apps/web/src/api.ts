import { z } from "zod";
import { parcelStates } from "@r4t/contracts";

const instant = z.iso.datetime({ offset: true });

/** Allows only the fields that can be shared by both public polling and live snapshots. */
export const trackingSchema = z.object({
  trackingNumber: z.uuid(), state: z.enum(parcelStates),
  lastMilestone: z.object({ state: z.enum(parcelStates), recordedAt: z.iso.datetime() }).nullable(),
  checkedAt: z.iso.datetime(),
  eta: z.object({ earliestAt: instant, latestAt: instant }).nullable(),
  remainingStops: z.number().int().nonnegative().nullable(),
  activeDelay: z.boolean().optional(), deliveryConfirmed: z.boolean().optional(),
  forecastUnavailableReason: z.string(), nextAction: z.string(),
}).transform(({ activeDelay, deliveryConfirmed, ...snapshot }) => ({
  ...snapshot,
  ...(activeDelay === undefined ? {} : { activeDelay }),
  ...(deliveryConfirmed === undefined ? {} : { deliveryConfirmed }),
}));
export const browserConfigurationSchema = z.object({
  auth: z.object({ tenantId: z.uuid(), clientId: z.uuid(), scope: z.string() }).nullable(),
});
export const parcelSchema = z.object({
  id: z.number(), trackingNumber: z.uuid(), state: z.enum(parcelStates),
  senderId: z.number(), warehouseId: z.number().nullable(), truckId: z.number().nullable(),
});
export const versionedParcelSchema = parcelSchema.extend({ version: z.string().regex(/^[A-F0-9]{64}$/) });
export const catalogPageSchema = z.object({
  items: z.array(z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("warehouses"), id: z.number(), name: z.string(), city: z.string(), country: z.string() }),
    z.object({ kind: z.literal("trucks"), id: z.number(), name: z.string().nullable(),
      registration: z.string(), warehouseId: z.number().nullable() }),
    z.object({ kind: z.literal("drivers"), id: z.number(), lastName: z.string(), firstName: z.string(), active: z.boolean() }),
    z.object({ kind: z.literal("tours"), id: z.number(), driverId: z.number(), truckId: z.number(), state: z.string(),
      plannedStart: z.iso.datetime(), plannedEnd: z.iso.datetime().nullable(),
      actualStart: z.iso.datetime().nullable(), actualEnd: z.iso.datetime().nullable(),
      assignedParcels: z.number().int().nonnegative(), unplannedParcels: z.number().int().nonnegative() }),
  ])), total: z.number(), page: z.number(), pageSize: z.number(),
});
export const tourStopsSchema = z.object({ items: z.array(z.object({
  id: z.number(), order: z.number(), type: z.string(), address: z.string(),
  postalCode: z.string(), city: z.string(), country: z.string(), plannedArrival: z.iso.datetime().nullable(),
  collectionParcels: z.number(), deliveryParcels: z.number(),
})) });
export const senderSchema = z.object({
  id: z.number(), name: z.string(), city: z.string(), country: z.string(),
});
export const senderDetailSchema = senderSchema.extend({
  phone: z.string().nullable(), email: z.string().nullable(),
  address: z.string(), postalCode: z.string(),
});
export const historySchema = z.object({ items: z.array(z.object({
  id: z.string().regex(/^\d+$/), state: z.enum(parcelStates), recordedAt: z.iso.datetime(),
})) });
export const parcelPageSchema = z.object({
  items: z.array(parcelSchema), total: z.number(), page: z.number(), pageSize: z.number(),
});

const runId = z.number().int().positive();
const runRevision = z.string().regex(/^\d+$/);
const runTourSummarySchema = z.object({
  id: runId, truckId: runId, driverId: runId, state: z.string(), revision: runRevision,
});
const runTourListSchema = z.object({ items: z.array(runTourSummarySchema) });
const runTourSchema = runTourSummarySchema.extend({
  depotId: runId.nullable().optional(),
  stops: z.array(z.object({
    id: runId, order: z.number().int(), type: z.string(), city: z.string(), address: z.string(),
    arrivedAt: instant.nullable(), closedAt: instant.nullable(),
  })),
  parcels: z.array(z.object({
    trackingNumber: z.uuid(), deliveryStopId: runId, collectionStopId: runId.nullable(),
    charged: z.boolean(), unloaded: z.boolean(), outcome: z.string().nullable(), state: z.string(),
    recipientName: z.string().optional(), recipientPhone: z.string().nullable().optional(),
  })),
  incidents: z.array(z.object({
    id: runId, startsAt: instant, endsAt: instant.nullable(), resolvedAt: instant.nullable(),
    kind: z.string(), reason: z.string(),
  })),
  capacity: z.object({
    maxWeightG: z.number().positive(), maxVolumeCm3: z.number().positive(),
    fictive: z.boolean(), source: z.string(),
  }).nullable().optional(),
});
const runCommandResultSchema = z.object({
  revision: runRevision,
  attemptId: z.union([runId, runRevision]).optional(), proofId: z.union([runId, runRevision]).optional(),
});
const runPhotoSchema = z.object({ id: z.uuid(), expiresAt: instant });

export type RunScope = "operations" | "driver";
export type RunTourSummary = z.infer<typeof runTourSummarySchema>;
/** Private, scope-checked projection; do not reuse it for public tracking. */
export type RunTour = z.infer<typeof runTourSchema>;
/** Short-lived private reference, not a proof or a media access credential. */
export type RunPhoto = z.infer<typeof runPhotoSchema>;
export const runOutcomes = [
  "Livre", "Absent", "Refuse", "AdresseIncorrecte", "AccesImpossible", "ColisEndommage", "Autre",
] as const;
export type RunOutcome = typeof runOutcomes[number];
export type RunCommand =
  | { kind: "assign"; trackingNumber: string; deliveryStopId: number; source?: { tourId: number; revision: string } }
  | { kind: "reorder"; stopIds: number[] }
  | { kind: "load"; trackingNumber: string }
  | { kind: "unload"; trackingNumber: string }
  | { kind: "start" }
  | { kind: "arrive" | "close"; stopId: number }
  | { kind: "attempt"; trackingNumber: string; outcome: "Livre"; recipientName: string; depositId: string }
  | { kind: "attempt"; trackingNumber: string; outcome: Exclude<RunOutcome, "Livre"> }
  | { kind: "delay"; minutes: number; reason: string }
  | { kind: "resolveDelay"; incidentId: number };

/** A structured HTTP refusal, distinct from transport or response integrity failures. */
export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}

/** Validates the server response; rejects HTTP errors, invalid JSON and cancellation. */
export async function fetchApi<T>(
  path: string, schema: z.ZodType<T>, options: {
    token?: string; signal?: AbortSignal; method?: "PUT" | "POST"; json?: unknown; version?: string;
  } = {},
): Promise<T> {
  const response = await fetch(path, {
    cache: "no-store",
    method: options.method ?? "GET",
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.version ? { "If-Match": `"${options.version}"` } : {}),
    },
    ...(options.json !== undefined ? { body: JSON.stringify(options.json) } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    const error = z.object({ error: z.object({
      message: z.string(), requestId: z.string(), code: z.string().optional(),
    }) }).safeParse(body);
    if (error.success) {
      throw new ApiRequestError(`${error.data.error.message} Référence : ${error.data.error.requestId}`,
        response.status, error.data.error.code ?? "");
    }
    throw new Error(`Service indisponible (HTTP ${response.status}).`);
  }
  return schema.parse(body);
}

async function fetchRun<T>(path: string, schema: z.ZodType<T>, token: string, signal: AbortSignal,
  payload?: { body: BodyInit; contentType: string; expectOk?: boolean }) {
  const response = await fetch(path, {
    cache: "no-store", credentials: "same-origin", redirect: "error", signal,
    method: payload ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(payload ? { "Content-Type": payload.contentType } : {}),
    },
    ...(payload ? { body: payload.body } : {}),
  });
  if (!response.ok) {
    let code = "";
    let message = `Réponse du serveur : HTTP ${response.status}.`;
    try {
      const error = z.object({ error: z.object({
        code: z.string().optional(), message: z.string().optional(),
      }) }).safeParse(await response.json());
      if (error.success) {
        code = error.data.error.code ?? "";
        message = error.data.error.message ?? message;
      }
    } catch { /* An HTTP refusal can have an empty body. */ }
    throw new ApiRequestError(message, response.status, code);
  }
  if (payload?.expectOk && response.status !== 200) throw new Error("Confirmation serveur inattendue.");
  return schema.parse(await response.json());
}

/** Lists only the tours returned by the requested Entra-authorized API scope. */
export function listRunTours(scope: RunScope, token: string, signal: AbortSignal) {
  return fetchRun(`/api/${scope}/run/tours`, runTourListSchema, token, signal);
}

/** Reads a selected tour and rejects a response referring to a different resource. */
export async function readRunTour(scope: RunScope, id: number, token: string, signal: AbortSignal) {
  const tour = await fetchRun(`/api/${scope}/run/tours/${id}`, runTourSchema, token, signal);
  if (tour.id !== id) throw new Error("Tournée incohérente.");
  return tour;
}

/** Sends the already serialized command verbatim so an uncertain write can be replayed safely. */
export function postRunCommand(scope: RunScope, id: number, body: string, token: string, signal: AbortSignal) {
  return fetchRun(`/api/${scope}/run/tours/${id}/commands`, runCommandResultSchema, token, signal,
    { body, contentType: "application/json", expectOk: true });
}

/** Uploads the file as a private binary deposit; this request is never replayed automatically. */
export function uploadRunPhoto(id: number, trackingNumber: string, file: File, token: string, signal: AbortSignal) {
  return fetchRun(`/api/driver/run/tours/${id}/parcels/${encodeURIComponent(trackingNumber)}/photo`,
    runPhotoSchema, token, signal, { body: file, contentType: file.type });
}
