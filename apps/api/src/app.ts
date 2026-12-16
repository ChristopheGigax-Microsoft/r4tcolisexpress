import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler, type RequestHandler, type Response, type Router } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { catalogKinds, parcelStates, stopTypes, type BrowserConfiguration } from "@r4t/contracts";
import { z } from "zod";
import type { AuthenticationConfiguration } from "./config.js";
import { AuthenticationUnavailableError, type TokenVerifier } from "./authentication.js";
import type { CockpitReader } from "./repository.js";
import type { ParcelCommands } from "./parcel-commands.js";
import type { PlanningResult, TourPlanningCommands } from "./tour-planning.js";
import { createPublicSnapshotHandler, publicSnapshot } from "./public-stream.js";

/** A client-safe API error; callers must not pass raw infrastructure error messages. */
export class HttpProblem extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const searchPage = {
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};
const parcelQuery = z.object({
  ...searchPage,
  trackingNumber: z.uuid().optional(),
  state: z.enum(parcelStates).optional(),
  senderId: z.coerce.number().int().positive().max(2_147_483_647).optional(),
}).strict();
const senderQuery = z.object({
  ...searchPage,
  id: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  name: z.string().trim().min(1).max(200).optional(),
}).strict();

export interface AppDependencies {
  reader: CockpitReader;
  commands: ParcelCommands;
  planning: TourPlanningCommands;
  auth: AuthenticationConfiguration | null;
  verifyToken: TokenVerifier | null;
  /** Mounted only after the same server-validated Operations policy as built-in routes. */
  operationsRouters?: readonly Router[];
  /** Mounted after token validation; each handler must enforce the SQL driver grant. */
  driverRouter?: Router;
  shutdownSignal?: AbortSignal;
}

/** No listener or SQL connection is started; caller owns dependencies and shutdown. */
export function createApp({ reader, commands, planning, auth, verifyToken, operationsRouters = [],
  driverRouter, shutdownSignal }: AppDependencies) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use((_request, response, next) => {
    response.locals.requestId = randomUUID();
    response.set("Cache-Control", "no-store");
    response.set("X-Request-Id", String(response.locals.requestId));
    next();
  });
  app.use(rateLimit({
    windowMs: 60_000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false,
    handler: (_request, _response, next) => next(new HttpProblem(
      429, "RATE_LIMITED", "Trop de requêtes. Réessayez dans une minute.",
    )),
  }));
  app.get("/health/live", (_request, response) => response.json({ status: "alive" }));
  app.get("/health/ready", async (_request, response) => {
    await reader.ping();
    response.json({ status: "ready", persistence: "sql" });
  });
  app.get("/api/config", (_request, response) => {
    const configuration: BrowserConfiguration = {
      auth: auth ? {
        tenantId: auth.tenantId,
        clientId: auth.clientId,
        scope: `api://${auth.audience.replace(/^api:\/\//, "")}/${auth.requiredScope}`,
      } : null,
    };
    response.json(configuration);
  });
  app.get("/api/public/parcels/:trackingNumber", async (request, response) => {
    const trackingNumber = z.uuid().parse(request.params.trackingNumber);
    const tracking = await reader.publicTracking(trackingNumber);
    if (!tracking) throw new HttpProblem(404, "NOT_FOUND", "Aucun colis trouvé pour ce numéro.");
    response.json(publicSnapshot(tracking));
  });
  app.get("/api/public/parcels/:trackingNumber/events",
    createPublicSnapshotHandler(reader, shutdownSignal ? { shutdownSignal } : {}));

  const authenticated: RequestHandler = async (request, response, next) => {
    if (!auth || !verifyToken) {
      throw new HttpProblem(503, "AUTH_NOT_CONFIGURED", "Accès interne fermé : configuration Entra requise.");
    }
    const match = /^Bearer ([^\s]+)$/i.exec(request.header("authorization") ?? "");
    if (!match?.[1]) throw new HttpProblem(401, "UNAUTHENTICATED", "Connexion employé requise.");
    let principal;
    try {
      principal = await verifyToken(match[1]);
    } catch (error) {
      if (error instanceof AuthenticationUnavailableError) {
        throw new HttpProblem(503, "IDENTITY_UNAVAILABLE", "Service d’identité indisponible. Réessayez plus tard.");
      }
      throw new HttpProblem(401, "INVALID_TOKEN", "Session invalide ou expirée. Reconnectez-vous.");
    }
    response.locals.principal = principal;
    next();
  };
  const operationsOnly: RequestHandler = (_request, response, next) => {
    const principal = z.object({ roles: z.array(z.string()) }).parse(response.locals.principal);
    if (!principal.roles.includes("Operations")) {
      throw new HttpProblem(403, "FORBIDDEN", "Le rôle exploitation est requis.");
    }
    next();
  };
  app.use("/api/operations", authenticated, operationsOnly);
  for (const router of operationsRouters) app.use("/api/operations", router);
  if (driverRouter) app.use("/api/driver", authenticated, driverRouter);
  const sqlId = z.coerce.number().int().positive().max(2_147_483_647);
  const instant = z.iso.datetime({ offset: true }).refine((value) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999;
  }).transform((value) => new Date(value).toISOString());
  function planningResponse(result: PlanningResult, response: Response) {
    if (result.outcome === "created" || result.outcome === "existing") {
      response.status(result.outcome === "created" ? 201 : 200).json(result);
      return;
    }
    const messages = {
      driver_missing: "Chauffeur introuvable.",
      driver_inactive: "Ce chauffeur est inactif.",
      truck_missing: "Véhicule introuvable.",
      resource_busy: "Chauffeur ou véhicule déjà réservé, ou fin opérationnelle inconnue. Relisez le planning.",
      tour_missing: "Tournée introuvable.",
      not_planned: "Cette tournée n’est plus un planning vierge de visite. Aucune étape modifiée.",
      stop_occupied: "Cet ordre est déjà occupé par une autre étape. Relisez la tournée.",
    };
    const status = ["driver_missing", "truck_missing", "tour_missing"].includes(result.outcome) ? 404 : 409;
    throw new HttpProblem(status, result.outcome.toUpperCase(), messages[result.outcome]);
  }
  app.put("/api/operations/planned-tours", express.json({ limit: "4kb" }), async (request, response) => {
    const parsed = z.object({
      driverId: z.number().int().positive().max(2_147_483_647),
      truckId: z.number().int().positive().max(2_147_483_647),
      plannedStart: instant, plannedEnd: instant,
    }).strict().refine((value) => value.plannedStart < value.plannedEnd).safeParse(request.body);
    if (!parsed.success) throw new HttpProblem(400, "INVALID_PLANNING",
      "Vérifiez les identifiants et un créneau début/fin avec fuseau explicite, strictement croissant.");
    planningResponse(await planning.ensureTour(parsed.data), response);
  });
  app.put("/api/operations/tours/:id/stops/:order", express.json({ limit: "4kb" }), async (request, response) => {
    const id = sqlId.parse(request.params.id);
    const order = sqlId.parse(request.params.order);
    const input = z.object({
      type: z.enum(stopTypes), address: z.string().trim().min(1).max(255),
      postalCode: z.string().trim().min(1).max(20), city: z.string().trim().min(1).max(100),
      country: z.string().trim().min(1).max(100),
    }).strict().parse(request.body);
    planningResponse(await planning.ensureStop(id, order, input), response);
  });
  app.get("/api/operations/catalog/:kind", async (request, response) => {
    response.json(await reader.catalog(z.enum(catalogKinds).parse(request.params.kind),
      z.object(searchPage).strict().parse(request.query)));
  });
  app.get("/api/operations/tours/:id/stops", async (request, response) => {
    const id = z.coerce.number().int().positive().max(2_147_483_647).parse(request.params.id);
    const stops = await reader.tourStops(id);
    if (!stops) throw new HttpProblem(404, "NOT_FOUND", "Tournée introuvable.");
    response.json({ items: stops });
  });
  app.get("/api/operations/parcels", async (request, response) => {
    response.json(await reader.parcels(parcelQuery.parse(request.query)));
  });
  app.get("/api/operations/parcels/:trackingNumber", async (request, response) => {
    const parcel = await commands.current(z.uuid().parse(request.params.trackingNumber));
    if (!parcel) throw new HttpProblem(404, "NOT_FOUND", "Colis introuvable.");
    response.set("ETag", `"${parcel.version}"`).json(parcel);
  });
  app.put("/api/operations/parcels/:trackingNumber/transit", express.json({ limit: "4kb" }), async (request, response) => {
    const trackingNumber = z.uuid().parse(request.params.trackingNumber);
    const match = request.header("If-Match");
    if (!match) throw new HttpProblem(428, "PRECONDITION_REQUIRED", "Relisez la fiche avant de modifier ce colis.");
    const expectedVersion = z.string().regex(/^"[A-F0-9]{64}"$/).parse(match).slice(1, -1);
    const { reason } = z.object({ reason: z.string().trim().min(5).max(200) }).strict().parse(request.body);
    const principal = z.object({ tenantId: z.uuid(), objectId: z.uuid() }).parse(response.locals.principal);
    const result = await commands.moveToTransit({
      trackingNumber, expectedVersion, reason,
      actor: { ...principal, requestId: String(response.locals.requestId) },
    });
    switch (result.outcome) {
      case "not_found": throw new HttpProblem(404, "NOT_FOUND", "Colis introuvable.");
      case "conflict": throw new HttpProblem(412, "VERSION_CONFLICT",
        "Le colis a changé. Relisez la fiche avant toute nouvelle action.");
      case "transition_refused": throw new HttpProblem(409, "TRANSITION_REFUSED",
        "Cet état ne permet pas le passage en transit. Aucune modification enregistrée.");
      case "managed_by_tour": throw new HttpProblem(409, "MANAGED_BY_TOUR",
        "Ce colis est suivi par une tournée. Utilisez le parcours de la tournée.");
      default: response.set("ETag", `"${result.parcel.version}"`).json(result.parcel);
    }
  });
  app.get("/api/operations/senders", async (request, response) => {
    response.json(await reader.senders(senderQuery.parse(request.query)));
  });
  app.get("/api/operations/senders/:id", async (request, response) => {
    const id = z.coerce.number().int().positive().max(2_147_483_647).parse(request.params.id);
    const sender = await reader.sender(id);
    if (!sender) throw new HttpProblem(404, "NOT_FOUND", "Expéditeur introuvable.");
    response.json(sender);
  });
  app.get("/api/operations/parcels/:trackingNumber/history", async (request, response) => {
    const history = await reader.history(z.uuid().parse(request.params.trackingNumber));
    if (!history) throw new HttpProblem(404, "NOT_FOUND", "Colis introuvable.");
    response.json({ items: history });
  });
  app.use((_request, _response, next) => next(new HttpProblem(404, "NOT_FOUND", "Route introuvable.")));
  const errors: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
    const requestId = String(response.locals.requestId);
    const problem = error instanceof HttpProblem ? error
      : error instanceof SyntaxError && "body" in error
        ? new HttpProblem(400, "INVALID_JSON", "Corps JSON invalide.")
      : typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large"
        ? new HttpProblem(413, "BODY_TOO_LARGE", "Requête trop volumineuse.")
      : error instanceof z.ZodError
        ? new HttpProblem(400, "INVALID_INPUT", "Paramètres invalides. Vérifiez le numéro ou les filtres.")
        : new HttpProblem(503, "SERVICE_UNAVAILABLE", "Service indisponible. Aucune donnée de secours n’est utilisée.");
    if (problem.status >= 500) {
      console.error(JSON.stringify({ event: "request_failed", requestId, code: problem.code }));
    }
    response.status(problem.status).json({ error: {
      code: problem.code, message: problem.message, requestId,
    } });
  };
  app.use(errors);
  return app;
}
