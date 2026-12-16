import {
  parcelStates,
  type Page,
  type ParcelHistoryEntry,
  type ParcelSummary,
  type PublicTracking,
  type SenderSummary,
  type SenderDetail,
  type CatalogKind,
  type CatalogItem,
  type TourStop,
} from "@r4t/contracts";
import { z } from "zod";
import type { SqlReader, SqlParameter } from "./database.js";

const stateSchema = z.enum(parcelStates);
const sqlDate = z.union([z.date(), z.iso.datetime()]).transform((value) =>
  value instanceof Date ? value.toISOString() : value,
);
const parcelSchema = z.object({
  id: z.number().int().positive(),
  trackingNumber: z.uuid(),
  state: stateSchema,
  senderId: z.number().int().positive(),
  warehouseId: z.number().int().positive().nullable(),
  truckId: z.number().int().positive().nullable(),
});
const senderSchema = z.object({
  id: z.number().int().positive(), name: z.string(), city: z.string(), country: z.string(),
});
const totalSchema = z.object({ total: z.number().int().nonnegative() });

export interface SearchPage {
  page: number;
  pageSize: number;
}

export interface ParcelSearch extends SearchPage {
  trackingNumber?: string | undefined;
  state?: typeof parcelStates[number] | undefined;
  senderId?: number | undefined;
}

export interface SenderSearch extends SearchPage {
  name?: string | undefined;
  id?: number | undefined;
}

/** Caller must enforce operations authorization before exposing these methods. */
export interface CockpitReader {
  ping(): Promise<void>;
  publicTracking(trackingNumber: string): Promise<PublicTracking | null>;
  parcels(search: ParcelSearch): Promise<Page<ParcelSummary>>;
  senders(search: SenderSearch): Promise<Page<SenderSummary>>;
  sender(id: number): Promise<SenderDetail | null>;
  history(trackingNumber: string): Promise<ParcelHistoryEntry[] | null>;
  catalog(kind: CatalogKind, search: SearchPage): Promise<Page<CatalogItem>>;
  tourStops(tourId: number): Promise<TourStop[] | null>;
}

const nextActions: Record<typeof parcelStates[number], string> = {
  Enregistre: "La prise en charge reste à confirmer.",
  EnTransit: "Consultez le suivi pour le prochain jalon.",
  EnLivraison: "Une présentation est attendue ; aucune heure précise n’est disponible.",
  Livre: "La livraison est déclarée. Les détails et preuves nécessitent une autorisation distincte.",
  Retourne: "Contactez votre expéditeur pour la suite du retour.",
  Annule: "Contactez votre expéditeur si un nouvel envoi est nécessaire.",
  Perdu: "Contactez votre expéditeur pour faire qualifier une recherche par l’exploitation.",
};

export const publicTrackingColumns = `CONVERT(varchar(36), c.C01) AS trackingNumber, c.C19 AS state,
  h.C19 AS milestoneState, h.C28 AS recordedAt, SYSUTCDATETIME() AS checkedAt`;
export const latestPublicMilestone = `OUTER APPLY (
  SELECT TOP (1) C19, C28 FROM dbo.HistoriqueColis
  WHERE ColisId = c.Id ORDER BY C28 DESC, Id DESC
) h`;
export const publicTrackingRow = z.object({
  trackingNumber: z.uuid(), state: stateSchema, milestoneState: stateSchema.nullable(),
  recordedAt: sqlDate.nullable(), checkedAt: sqlDate,
});

/** Converts verified SQL facts to the minimum public parcel view before adding forecasts. */
export function projectPublicTracking(row: z.infer<typeof publicTrackingRow>): PublicTracking {
  return {
    trackingNumber: row.trackingNumber,
    state: row.state,
    lastMilestone: row.milestoneState && row.recordedAt
      ? { state: row.milestoneState, recordedAt: row.recordedAt } : null,
    checkedAt: row.checkedAt,
    eta: null,
    remainingStops: null,
    forecastUnavailableReason: "Les informations nécessaires au calcul ne sont pas disponibles.",
    nextAction: nextActions[row.state],
  };
}

const parcelColumns = `c.Id AS id, CONVERT(varchar(36), c.C01) AS trackingNumber,
  c.C19 AS state, c.ExpediteurId AS senderId, c.EntrepotId AS warehouseId, c.CamionId AS truckId`;

const catalogs = {
  warehouses: { table: "dbo.Entrepots", columns: "C02 AS name, C23 AS city, C24 AS country",
    schema: z.object({ kind: z.literal("warehouses"), id: z.number(), name: z.string(), city: z.string(), country: z.string() }) },
  trucks: { table: "dbo.Camions", columns: "C02 AS name, C03 AS registration, EntrepotRattachementId AS warehouseId",
    schema: z.object({ kind: z.literal("trucks"), id: z.number(), name: z.string().nullable(),
      registration: z.string(), warehouseId: z.number().nullable() }) },
  drivers: { table: "dbo.Chauffeurs", columns: "C02 AS lastName, C04 AS firstName, C07 AS active",
    schema: z.object({ kind: z.literal("drivers"), id: z.number(), lastName: z.string(), firstName: z.string(), active: z.boolean() }) },
  tours: { table: "dbo.Tournees", columns: `ChauffeurId AS driverId, CamionId AS truckId, C19 AS state,
      C36 AS plannedStart, C37 AS plannedEnd, C38 AS actualStart, C39 AS actualEnd,
      (SELECT COUNT(*) FROM dbo.ColisTournees ct WHERE ct.TourneeId = resource.Id) AS assignedParcels,
      (SELECT COUNT(*) FROM dbo.ColisTournees ct WHERE ct.TourneeId = resource.Id
        AND ct.EtapeCollecteId IS NULL AND ct.EtapeLivraisonId IS NULL) AS unplannedParcels`,
    schema: z.object({ kind: z.literal("tours"), id: z.number(), driverId: z.number(), truckId: z.number(),
      state: z.string(), plannedStart: sqlDate, plannedEnd: sqlDate.nullable(),
      actualStart: sqlDate.nullable(), actualEnd: sqlDate.nullable(),
      assignedParcels: z.number().int().nonnegative(), unplannedParcels: z.number().int().nonnegative() }) },
} satisfies Record<CatalogKind, { table: string; columns: string; schema: z.ZodType<CatalogItem> }>;

/** Escapes LIKE metacharacters using SQL ESCAPE '~', preserving literal input. */
export function escapeSearchText(value: string): string {
  return value.replace(/[~%_\[]/g, (character) => `~${character}`);
}

function pageParameters(search: SearchPage): SqlParameter[] {
  return [
    { name: "offset", kind: "int", value: (search.page - 1) * search.pageSize },
    { name: "limit", kind: "int", value: search.pageSize },
  ];
}

/** Uses the existing Cxx columns; no schema or data changes are made. */
export class SqlCockpitReader implements CockpitReader {
  constructor(private readonly database: SqlReader,
    private readonly journeyTracking?: CockpitReader["publicTracking"]) {}

  async ping(): Promise<void> {
    const rows = await this.database.query("SELECT CAST(1 AS int) AS ready");
    z.array(z.object({ ready: z.literal(1) })).length(1).parse(rows);
  }

  async publicTracking(trackingNumber: string): Promise<PublicTracking | null> {
    if (this.journeyTracking) return this.journeyTracking(trackingNumber);
    const rows = await this.database.query(`
      SELECT ${publicTrackingColumns}
      FROM dbo.Colis c
      ${latestPublicMilestone}
      WHERE c.C01 = @trackingNumber`, [{ name: "trackingNumber", kind: "uuid", value: trackingNumber }]);
    if (rows.length === 0) return null;
    return projectPublicTracking(publicTrackingRow.parse(rows[0]));
  }

  async parcels(search: ParcelSearch): Promise<Page<ParcelSummary>> {
    const parameters = pageParameters(search);
    let predicate = "1 = 1";
    // An exact UUID never inherits business filters from an operations list.
    if (search.trackingNumber) {
      predicate = "c.C01 = @trackingNumber";
      parameters.push({ name: "trackingNumber", kind: "uuid", value: search.trackingNumber });
    } else if (search.state) {
      predicate = "c.C19 = @state";
      parameters.push({ name: "state", kind: "text", value: search.state });
    }
    if (!search.trackingNumber && search.senderId !== undefined) {
      predicate += " AND c.ExpediteurId = @senderId";
      parameters.push({ name: "senderId", kind: "int", value: search.senderId });
    }
    const rows = await this.database.query(`
      WITH matching AS (SELECT ${parcelColumns} FROM dbo.Colis c WHERE ${predicate})
      SELECT totals.total, items.*
      FROM (SELECT COUNT(*) AS total FROM matching) totals
      OUTER APPLY (
        SELECT * FROM matching ORDER BY id OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
      ) items`, parameters);
    const total = totalSchema.parse(rows[0]).total;
    const items = rows.filter((row) => z.object({ id: z.null() }).safeParse(row).success === false)
      .map((row) => parcelSchema.parse(row));
    return { items, total, page: search.page, pageSize: search.pageSize };
  }

  async senders(search: SenderSearch): Promise<Page<SenderSummary>> {
    const parameters = pageParameters(search);
    const conditions: string[] = [];
    if (search.id !== undefined) {
      conditions.push("e.Id = @senderId");
      parameters.push({ name: "senderId", kind: "int", value: search.id });
    } else if (search.name) {
      conditions.push("e.C02 COLLATE Latin1_General_100_CI_AI_SC LIKE @name ESCAPE N'~'");
      parameters.push({ name: "name", kind: "text", value: `%${escapeSearchText(search.name.trim())}%` });
    }
    const predicate = conditions.length ? conditions.join(" AND ") : "1 = 1";
    const rows = await this.database.query(`
      WITH matching AS (
        SELECT e.Id AS id, e.C02 AS name, e.C23 AS city, e.C24 AS country
        FROM dbo.Expediteurs e WHERE ${predicate}
      )
      SELECT totals.total, items.*
      FROM (SELECT COUNT(*) AS total FROM matching) totals
      OUTER APPLY (
        SELECT * FROM matching ORDER BY id OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
      ) items`, parameters);
    const total = totalSchema.parse(rows[0]).total;
    return {
      items: rows.filter((row) => !z.object({ id: z.null() }).safeParse(row).success)
        .map((row) => senderSchema.parse(row)),
      total, page: search.page, pageSize: search.pageSize,
    };
  }

  async history(trackingNumber: string): Promise<ParcelHistoryEntry[] | null> {
    const rows = await this.database.query(`
      SELECT CONVERT(varchar(20), h.Id) AS id, h.C19 AS state, h.C28 AS recordedAt
      FROM dbo.Colis c LEFT JOIN dbo.HistoriqueColis h ON h.ColisId = c.Id
      WHERE c.C01 = @trackingNumber ORDER BY h.C28, h.Id`,
    [{ name: "trackingNumber", kind: "uuid", value: trackingNumber }]);
    if (rows.length === 0) return null;
    return rows.filter((row) => !z.object({ id: z.null() }).safeParse(row).success)
      .map((row) => z.object({
        id: z.string().regex(/^\d+$/), state: stateSchema, recordedAt: sqlDate,
      }).parse(row));
  }

  async sender(id: number): Promise<SenderDetail | null> {
    const rows = await this.database.query(`
      SELECT Id AS id, C02 AS name, C23 AS city, C24 AS country,
        C05 AS phone, C06 AS email, C21 AS address, C22 AS postalCode
      FROM dbo.Expediteurs WHERE Id = @senderId`, [{ name: "senderId", kind: "int", value: id }]);
    if (rows.length === 0) return null;
    return senderSchema.extend({
      phone: z.string().nullable(), email: z.string().nullable(),
      address: z.string(), postalCode: z.string(),
    }).parse(rows[0]);
  }

  async catalog(kind: CatalogKind, search: SearchPage): Promise<Page<CatalogItem>> {
    const definition = catalogs[kind];
    const rows = await this.database.query(`
      WITH matching AS (SELECT Id AS id, ${definition.columns} FROM ${definition.table} AS resource)
      SELECT N'${kind}' AS kind, totals.total, items.*
      FROM (SELECT COUNT(*) AS total FROM matching) totals
      OUTER APPLY (
        SELECT * FROM matching ORDER BY id OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
      ) items`, pageParameters(search));
    return {
      items: rows.filter((row) => !z.object({ id: z.null() }).safeParse(row).success)
        .map((row) => definition.schema.parse(row)),
      total: totalSchema.parse(rows[0]).total, page: search.page, pageSize: search.pageSize,
    };
  }

  async tourStops(tourId: number): Promise<TourStop[] | null> {
    const rows = await this.database.query(`
      SELECT e.Id AS id, e.C25 AS [order], e.C26 AS type, e.C21 AS address,
        e.C22 AS postalCode, e.C23 AS city, e.C24 AS country, e.C27 AS plannedArrival,
        (SELECT COUNT(*) FROM dbo.ColisTournees ct
          WHERE ct.TourneeId = t.Id AND ct.EtapeCollecteId = e.Id) AS collectionParcels,
        (SELECT COUNT(*) FROM dbo.ColisTournees ct
          WHERE ct.TourneeId = t.Id AND ct.EtapeLivraisonId = e.Id) AS deliveryParcels
      FROM dbo.Tournees t LEFT JOIN dbo.EtapesTournee e ON e.TourneeId = t.Id
      WHERE t.Id = @tourId ORDER BY e.C25`,
    [{ name: "tourId", kind: "int", value: tourId }]);
    if (rows.length === 0) return null;
    return rows.filter((row) => !z.object({ id: z.null() }).safeParse(row).success).map((row) => z.object({
      id: z.number(), order: z.number(), type: z.string(), address: z.string(),
      postalCode: z.string(), city: z.string(), country: z.string(), plannedArrival: sqlDate.nullable(),
      collectionParcels: z.number().int().nonnegative(), deliveryParcels: z.number().int().nonnegative(),
    }).parse(row));
  }
}
