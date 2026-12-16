import { parcelStates, stopTypes, type PublicTracking } from "@r4t/contracts";
import { z } from "zod";
import type { Principal } from "./authentication.js";
import type { SqlReader, SqlParameter } from "./database.js";
import { projectRouteForecast } from "./route-forecast.js";
import { latestPublicMilestone, projectPublicTracking, publicTrackingColumns, publicTrackingRow } from "./repository.js";

type Scope = "operations" | "driver";
const date = z.union([z.date(), z.iso.datetime(), z.iso.datetime({ local: true })]).transform((value) =>
  value instanceof Date ? value.toISOString() : value.endsWith("Z") ? value : `${value}Z`);
const sqlJson = z.string().transform((value): unknown => JSON.parse(value));
const sqlArray = z.union([z.null().transform((): unknown => []), sqlJson]);
const route = z.object({
  id: z.number(), truckId: z.number(), driverId: z.number(), state: z.string(),
  revision: z.string().regex(/^\d+$/),
});
const stop = z.object({
  id: z.number(), order: z.number(), type: z.enum(stopTypes), city: z.string(), address: z.string(),
  arrivedAt: date.nullable(), closedAt: date.nullable(),
});
const parcel = z.object({
  trackingNumber: z.uuid(), deliveryStopId: z.number(), collectionStopId: z.number().nullable(),
  charged: z.boolean(), unloaded: z.boolean(), outcome: z.string().nullable(), state: z.enum(parcelStates),
  recipientName: z.string(), recipientPhone: z.string().nullable(),
});
const incident = z.object({
  id: z.number(), startsAt: date, endsAt: date.nullable(), resolvedAt: date.nullable(),
  kind: z.string(), reason: z.string(),
});
const capacity = z.object({
  maxWeightG: z.number(), maxVolumeCm3: z.number(), fictive: z.boolean(), source: z.string(),
});
const details = route.extend({
  depotId: z.number().nullable(),
  stops: sqlArray.pipe(z.array(stop)), parcels: sqlArray.pipe(z.array(parcel)),
  incidents: sqlArray.pipe(z.array(incident)), capacity: sqlJson.pipe(capacity.nullable()).nullable(),
});
const publicVisit = stop.pick({ id: true, order: true, type: true, arrivedAt: true, closedAt: true });
const persistedPublicRun = publicTrackingRow.extend({
  actualStart: date.nullable(),
  targetId: z.number().nullable(), replan: z.boolean(), confirmed: z.boolean(),
  visits: sqlJson.pipe(z.array(publicVisit)),
  incidents: sqlJson.pipe(z.array(incident.pick({ startsAt: true, endsAt: true, resolvedAt: true }))),
});
const identity = (actor: Principal): SqlParameter[] => [
  { name: "tenantId", kind: "uuid", value: actor.tenantId },
  { name: "objectId", kind: "uuid", value: actor.objectId },
];
const driverGrant = `EXISTS (
  SELECT 1 FROM cockpit.Habilitations h JOIN dbo.Chauffeurs d ON d.Id = h.ChauffeurId
  WHERE h.TenantId = @tenantId AND h.ObjectId = @objectId AND d.Id = t.ChauffeurId AND d.C07 = 1
)`;
const projection = `t.Id AS id, t.CamionId AS truckId, t.ChauffeurId AS driverId, t.C19 AS state,
  CONVERT(varchar(20), COALESCE((SELECT MAX(c.Id) FROM cockpit.Commandes c WHERE c.TourneeId = t.Id), 0)) AS revision`;
const routeId = (id: number): SqlParameter => ({ name: "tourId", kind: "int", value: id });
const tracking = (value: string): SqlParameter => ({ name: "tracking", kind: "uuid", value });
const visibleEpisodes = `a.FinAt IS NULL OR EXISTS (SELECT 1 FROM dbo.TentativesLivraison x
  WHERE x.CockpitAffectationId = a.Id)`;
const availablePhoto = `FROM cockpit.Affectations a
  JOIN dbo.Tournees t ON t.Id = a.TourneeId
  JOIN dbo.Colis c ON c.Id = a.ColisId
  JOIN dbo.EtapesTournee e ON e.Id = a.EtapeLivraisonId
  WHERE t.Id = @tourId AND c.C01 = @tracking AND t.C19 = N'EnCours'
    AND a.FinAt IS NULL AND a.ChargeAt IS NOT NULL AND a.DechargeAt IS NULL
    AND c.C19 = N'EnLivraison' AND e.CockpitArriveeAt IS NOT NULL AND e.CockpitClotureAt IS NULL
    AND NOT EXISTS (SELECT 1 FROM dbo.TentativesLivraison WHERE CockpitAffectationId = a.Id)
    AND ${driverGrant}`;

/** Counts and forecast inputs come from one committed route view, never from pre-commit messages. */
async function routeTransaction(database: SqlReader, query: string, parameters: SqlParameter[]) {
  return database.query(`
    SET XACT_ABORT ON;
    BEGIN TRY
      BEGIN TRANSACTION;
      DECLARE @readLock int;
      EXEC @readLock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TourPlanning.v1',
        @LockMode = 'Shared', @LockOwner = 'Transaction', @LockTimeout = 4000;
      IF @readLock < 0 THROW 51100, N'Cockpit route read lock unavailable.', 1;
      ${query}
      COMMIT;
    END TRY
    BEGIN CATCH
      IF XACT_STATE() <> 0 ROLLBACK;
      THROW;
    END CATCH;`, parameters);
}

function parse<T>(schema: z.ZodType<T>, rows: unknown): T {
  const parsed = schema.safeParse(rows);
  if (!parsed.success) throw new Error("Invalid SQL operational projection", { cause: parsed.error });
  return parsed.data;
}

/** Call only with a verified principal; Operations additionally requires the Operations role. */
export class SqlRunReader {
  constructor(private readonly database: SqlReader) {}

  async list(scope: Scope, actor: Principal) {
    const rows = await this.database.query(`SELECT TOP (100) ${projection}
      FROM dbo.Tournees t WHERE ${scope === "driver" ? driverGrant : "1 = 1"}
      ORDER BY CASE t.C19 WHEN N'EnCours' THEN 0 WHEN N'Planifiee' THEN 1 ELSE 2 END, t.C36 DESC, t.Id DESC`,
    scope === "driver" ? identity(actor) : []);
    return parse(z.array(route), rows);
  }

  async detail(scope: Scope, actor: Principal, id: number) {
    const rows = await routeTransaction(this.database, `SELECT ${projection}, t.EntrepotDepartId AS depotId,
      (SELECT e.Id AS id, e.C25 AS [order], e.C26 AS type, e.C23 AS city,
        CONCAT(e.C21, N', ', e.C22, N' ', e.C23, N', ', e.C24) AS address,
        e.CockpitArriveeAt AS arrivedAt, e.CockpitClotureAt AS closedAt
        FROM dbo.EtapesTournee e WHERE e.TourneeId = t.Id ORDER BY e.C25
        FOR JSON PATH, INCLUDE_NULL_VALUES) AS stops,
      (SELECT CONVERT(varchar(36),c.C01) AS trackingNumber, a.EtapeLivraisonId AS deliveryStopId,
        a.EtapeCollecteId AS collectionStopId, CAST(IIF(a.ChargeAt IS NULL,0,1) AS bit) AS charged,
        CAST(IIF(a.DechargeAt IS NULL,0,1) AS bit) AS unloaded,
        tl.C35 AS outcome, c.C19 AS state, c.C12 AS recipientName, c.C13 AS recipientPhone
        FROM cockpit.Affectations a JOIN dbo.Colis c ON c.Id = a.ColisId
        LEFT JOIN dbo.TentativesLivraison tl ON tl.CockpitAffectationId = a.Id
        WHERE a.TourneeId = t.Id AND (${visibleEpisodes}) AND a.Id = (
          SELECT MAX(recent.Id) FROM cockpit.Affectations recent
          WHERE recent.TourneeId = a.TourneeId AND recent.ColisId = a.ColisId)
        ORDER BY c.Id FOR JSON PATH, INCLUDE_NULL_VALUES) AS parcels,
      (SELECT i.Id AS id, i.Type AS kind, i.Motif AS reason, i.DebutAt AS startsAt,
        i.FinPrevueAt AS endsAt, i.ResoluAt AS resolvedAt FROM cockpit.Incidents i
        WHERE i.TourneeId = t.Id ORDER BY i.Id FOR JSON PATH, INCLUDE_NULL_VALUES) AS incidents,
      NULLIF((SELECT TOP(1) cap.PoidsMaxG AS maxWeightG, cap.VolumeMaxCm3 AS maxVolumeCm3,
        cap.Fictive AS fictive, cap.Source AS source FROM cockpit.CapacitesVehicule cap
        WHERE cap.CamionId = t.CamionId ORDER BY cap.Version DESC FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), N'') AS capacity
      FROM dbo.Tournees t WHERE t.Id = @tourId AND ${scope === "driver" ? driverGrant : "1 = 1"};`,
    [routeId(id), ...(scope === "driver" ? identity(actor) : [])]);
    return rows.length === 0 ? null : parse(details, rows[0]);
  }

  async canStagePhoto(actor: Principal, id: number, trackingNumber: string) {
    const rows = await this.database.query(`SELECT TOP(1) a.ColisId AS parcelId ${availablePhoto};`,
      [routeId(id), tracking(trackingNumber), ...identity(actor)]);
    return rows.length > 0;
  }

  /** Rechecks the assigned driver and parcel after the binary was received. */
  async registerPhoto(actor: Principal, tourId: number, trackingNumber: string, id: string, expiresAt: string) {
    const rows = await routeTransaction(this.database, `INSERT cockpit.DepotsPhoto(Id,ColisId,TenantId,ObjectId,ExpireAt)
      SELECT TOP(1) @deposit, a.ColisId, @tenantId, @objectId, CONVERT(datetime2(7),@expiresAt,127)
      ${availablePhoto};
      DECLARE @registered int = @@ROWCOUNT;
      SELECT @registered AS registered;`,
    [routeId(tourId), tracking(trackingNumber), ...identity(actor), { name: "deposit", kind: "uuid", value: id },
      { name: "expiresAt", kind: "text", value: expiresAt }]);
    return parse(z.object({ registered: z.union([z.literal(0), z.literal(1)]) }), rows[0]).registered === 1;
  }

  /** Reads the public milestone and simulation facts together, without exposing route IDs or media. */
  async publicTracking(trackingNumber: string, simulation: SimulationDurations) {
    const rows = await routeTransaction(this.database, `SELECT ${publicTrackingColumns},
      t.C38 AS actualStart, a.EtapeLivraisonId AS targetId,
      CAST(IIF(EXISTS (SELECT 1 FROM cockpit.Incidents i WHERE i.ColisId = c.Id
        AND i.Type = N'Replanification' AND i.ResoluAt IS NULL), 1, 0) AS bit) AS replan,
      CAST(IIF(EXISTS (SELECT 1 FROM cockpit.Affectations verified
        JOIN dbo.TentativesLivraison tl ON tl.CockpitAffectationId = verified.Id
        JOIN dbo.PreuvesLivraison p ON p.TentativeLivraisonId = tl.Id
        JOIN cockpit.DepotsPhoto d ON d.PreuveId = p.Id
        WHERE verified.ColisId = c.Id AND tl.C35 = N'Livre' AND d.ColisId = c.Id), 1, 0) AS bit) AS confirmed,
      COALESCE((SELECT e.Id AS id, e.C25 AS [order], e.C26 AS type, e.CockpitArriveeAt AS arrivedAt,
        e.CockpitClotureAt AS closedAt FROM dbo.EtapesTournee e WHERE e.TourneeId = t.Id
        ORDER BY e.C25 FOR JSON PATH, INCLUDE_NULL_VALUES), N'[]') AS visits,
      COALESCE((SELECT i.DebutAt AS startsAt, i.FinPrevueAt AS endsAt, i.ResoluAt AS resolvedAt
        FROM cockpit.Incidents i WHERE i.TourneeId = t.Id AND i.Type = N'Retard'
        FOR JSON PATH, INCLUDE_NULL_VALUES), N'[]') AS incidents
      FROM dbo.Colis c LEFT JOIN cockpit.Affectations a ON a.ColisId = c.Id AND a.FinAt IS NULL AND a.ChargeAt IS NOT NULL
      LEFT JOIN dbo.Tournees t ON t.Id = a.TourneeId AND t.C19 = N'EnCours'
      ${latestPublicMilestone} WHERE c.C01 = @tracking;`, [tracking(trackingNumber)]);
    return rows.length === 0 ? null : includeRunForecast(parse(persistedPublicRun, rows[0]), simulation);
  }
}

export interface SimulationDurations {
  travelMs: number;
  serviceMs: number;
  windowMs: number;
}

/** Only explicit journey facts drive the public indicators; notes, media and staff data are never projected. */
function includeRunForecast(data: z.infer<typeof persistedPublicRun>, simulation: SimulationDurations): PublicTracking {
  const base = projectPublicTracking(data);
  if (base.state === "Livre" && data.confirmed) {
    return { ...base, deliveryConfirmed: true, nextAction: "Livraison confirmée. La preuve reste privée." };
  }
  if (data.replan && (base.state === "EnLivraison" || base.state === "EnTransit")) {
    return { ...base, nextAction: "La présentation n’a pas abouti. Une nouvelle livraison est à planifier." };
  }
  if (base.state !== "EnLivraison" || data.actualStart === null || data.targetId === null) return base;

  const referenceAt = Date.parse(data.checkedAt);
  const open = data.visits.find((visit) => visit.closedAt === null);
  if (!open) return base;
  const anchor = Date.parse(open.arrivedAt ??
    [...data.visits].reverse().find((visit) => visit.closedAt !== null)?.closedAt ?? data.actualStart);
  const intervals = data.incidents.flatMap(({ startsAt, endsAt, resolvedAt }) => endsAt === null ? [] : [{
    startAt: Date.parse(startsAt),
    endAt: Math.min(Date.parse(endsAt), resolvedAt ? Date.parse(resolvedAt) : Infinity),
  }]).filter(({ startAt, endAt }) => startAt < endAt).sort((a, b) => a.startAt - b.startAt);
  let blockedUntil = anchor;
  let blockedMs = 0;
  for (const interval of intervals) {
    const start = Math.max(interval.startAt, blockedUntil);
    const end = Math.min(interval.endAt, referenceAt);
    if (end > start) { blockedMs += end - start; blockedUntil = end; }
  }
  const consumed = Math.max(0, referenceAt - anchor - blockedMs);
  const forecast = projectRouteForecast({
    active: true, positionKnown: true, referenceAt, targetId: data.targetId, windowMs: simulation.windowMs,
    blockedIntervals: intervals,
    visits: data.visits.map((visit) => ({
      id: visit.id, type: visit.type, closed: visit.closedAt !== null,
      travelMs: visit.id === open.id ? open.arrivedAt ? 0 : Math.max(0, simulation.travelMs - consumed)
        : simulation.travelMs,
      serviceMs: visit.id === open.id && open.arrivedAt ? Math.max(0, simulation.serviceMs - consumed)
        : simulation.serviceMs,
    })),
  });
  const activeDelay = intervals.some(({ startAt, endAt }) => startAt <= referenceAt && referenceAt < endAt);
  return { ...base, checkedAt: data.checkedAt, remainingStops: forecast.remainingStops, activeDelay,
    eta: forecast.eta ? { earliestAt: new Date(forecast.eta.earliestAt).toISOString(),
      latestAt: new Date(forecast.eta.latestAt).toISOString() } : null,
    nextAction: activeDelay ? "Un retard est signalé. Consultez la fenêtre actualisée."
      : forecast.eta ? "Une présentation est attendue. Consultez la fenêtre de livraison indicative." : base.nextAction,
  };
}
