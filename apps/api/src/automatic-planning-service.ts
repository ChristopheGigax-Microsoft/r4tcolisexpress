import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { AutomaticPlanningInput, AutomaticPlanningProposal } from "@r4t/contracts";
import type { Principal } from "./authentication.js";
import type { SqlReader, TransactionalDatabase } from "./database.js";
import { HttpProblem } from "./app.js";
import { automaticPlanningInput, generateAutomaticProposal, planningSnapshotSchema } from "./automatic-planning.js";
import { SqlTourPlanning } from "./tour-planning.js";
import { runCommand } from "./run-commands.js";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const lock = `DECLARE @planningLock int;
  EXEC @planningLock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TourPlanning.v1',
    @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
  IF @planningLock < 0 THROW 51020, N'Planning lock unavailable.', 1;`;
const available = (resource: string) => `NOT EXISTS (
  SELECT 1 FROM dbo.Tournees t WITH (UPDLOCK, HOLDLOCK)
  CROSS APPLY (SELECT CASE WHEN t.C38 < t.C36 THEN t.C38 ELSE t.C36 END AS starts,
    CASE WHEN t.C19 IN (N'Terminee',N'Annulee') AND t.C38 IS NOT NULL THEN t.C39
      WHEN t.C19 = N'Planifiee' AND t.C38 IS NULL AND t.C39 IS NULL THEN t.C37
      ELSE NULL END AS ends) reservation
  WHERE ${resource} AND NOT (t.C19 = N'Annulee' AND t.C38 IS NULL)
    AND reservation.starts < CONVERT(datetime2(7),@plannedEnd,127)
    AND (reservation.ends IS NULL OR reservation.ends > CONVERT(datetime2(7),@plannedStart,127)))`;

const snapshotSql = `SELECT
  (SELECT e.Id AS id,e.C02 AS name,e.C24 AS country FROM dbo.Entrepots e WITH (UPDLOCK,HOLDLOCK)
    WHERE e.Id = @warehouseId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) AS warehouse,
  (SELECT d.Id AS id,CONCAT(d.C04,N' ',d.C02) AS name FROM dbo.Chauffeurs d WITH (UPDLOCK,HOLDLOCK)
    WHERE d.Id IN (SELECT CONVERT(int,value) FROM OPENJSON(@driverIds)) AND d.C07 = 1
      AND ${available("t.ChauffeurId = d.Id")}
    ORDER BY d.Id FOR JSON PATH) AS drivers,
  (SELECT v.Id AS id,CONCAT(v.C02,N' · ',v.C03) AS name,
      c.Fictive AS fictive,CAST(IIF(v.C02 LIKE N'FICTIF - Cockpit %',1,0) AS bit) AS fixtureVehicle,
      c.Source AS source,c.PoidsMaxG AS maxWeightG,c.VolumeMaxCm3 AS maxVolumeCm3,
      c.LongueurMm AS lengthMm,c.LargeurMm AS widthMm,c.HauteurMm AS heightMm,
      c.PorteLargeurMm AS doorWidthMm,c.PorteHauteurMm AS doorHeightMm
    FROM dbo.Camions v WITH (UPDLOCK,HOLDLOCK)
    CROSS APPLY (SELECT TOP(1) * FROM cockpit.CapacitesVehicule c WITH (UPDLOCK,HOLDLOCK)
      WHERE c.CamionId = v.Id ORDER BY c.Version DESC) c
    WHERE v.Id IN (SELECT CONVERT(int,value) FROM OPENJSON(@truckIds)) AND v.EntrepotRattachementId = @warehouseId
      AND NULLIF(LTRIM(RTRIM(c.Source)),N'') IS NOT NULL
      AND ${available("t.CamionId = v.Id")}
      AND NOT EXISTS (SELECT 1 FROM dbo.Colis loaded WITH (UPDLOCK,HOLDLOCK) WHERE loaded.CamionId = v.Id)
    ORDER BY v.Id FOR JSON PATH) AS trucks,
  (SELECT TOP(101) c.Id AS id,CONVERT(varchar(36),c.C01) AS trackingNumber,
      c.C15 AS address,c.C16 AS postalCode,c.C17 AS city,c.C18 AS country,
      c.C08 AS lengthCm,c.C09 AS widthCm,c.C10 AS heightCm,c.C11 AS weightKg,
      CAST(IIF(c.C12 LIKE N'FICTIF - Cockpit %' AND ex.C02 LIKE N'FICTIF - Cockpit %',1,0) AS bit) AS fixture
    FROM dbo.Colis c WITH (UPDLOCK,HOLDLOCK)
    JOIN dbo.Expediteurs ex WITH (HOLDLOCK) ON ex.Id = c.ExpediteurId
    WHERE c.EntrepotId = @warehouseId AND c.CamionId IS NULL AND c.C19 IN (N'Enregistre',N'EnTransit')
      AND NOT EXISTS (SELECT 1 FROM cockpit.Affectations a WITH (UPDLOCK,HOLDLOCK)
        WHERE a.ColisId = c.Id AND a.FinAt IS NULL)
      AND NOT EXISTS (SELECT 1 FROM dbo.ColisTournees ct WITH (UPDLOCK,HOLDLOCK)
        JOIN dbo.Tournees old WITH (UPDLOCK,HOLDLOCK) ON old.Id = ct.TourneeId
        WHERE ct.ColisId = c.Id AND (old.C19 IN (N'Planifiee',N'EnCours') OR old.C38 IS NOT NULL AND old.C39 IS NULL))
      AND (EXISTS (SELECT 1 FROM dbo.Camions selectedOrdinaryTruck
          WHERE selectedOrdinaryTruck.Id IN (SELECT CONVERT(int,value) FROM OPENJSON(@truckIds))
            AND (selectedOrdinaryTruck.C02 IS NULL OR selectedOrdinaryTruck.C02 NOT LIKE N'FICTIF - Cockpit %'))
        OR (c.C12 LIKE N'FICTIF - Cockpit auto colis %'
          AND ex.C02 = N'FICTIF - Cockpit planification automatique v1'))
    ORDER BY CASE WHEN EXISTS (SELECT 1 FROM dbo.Camions selectedTruck
        WHERE selectedTruck.Id IN (SELECT CONVERT(int,value) FROM OPENJSON(@truckIds))
          AND selectedTruck.C02 LIKE N'FICTIF - Cockpit %')
      AND c.C12 LIKE N'FICTIF - Cockpit auto colis %'
      AND ex.C02 = N'FICTIF - Cockpit planification automatique v1' THEN 0 ELSE 1 END,
      c.Id FOR JSON PATH) AS parcels;`;

const snapshotRow = z.object({
  warehouse: z.string().nullable(),
  drivers: z.string().nullable().transform((value) => value ?? "[]"),
  trucks: z.string().nullable().transform((value) => value ?? "[]"),
  parcels: z.string().nullable().transform((value) => value ?? "[]"),
});
const committedResult = z.object({ kind: z.literal("automatic-plan"), tourIds: z.array(z.number().int().positive()).min(1) });
export const automaticPlanningCommit = z.object({
  input: automaticPlanningInput, fingerprint: z.string().regex(/^[a-f0-9]{64}$/), key: z.uuid(),
}).strict();

/** Reuses the existing tables, command journal and transactional assignment controls. No schema mutation. */
export class AutomaticPlanningService {
  constructor(private readonly database: TransactionalDatabase) {}

  private async proposal(database: SqlReader, input: AutomaticPlanningInput): Promise<AutomaticPlanningProposal> {
    const raw = snapshotRow.safeParse((await database.query(snapshotSql, [
      { name: "warehouseId", kind: "int", value: input.warehouseId },
      { name: "driverIds", kind: "text", value: JSON.stringify(input.driverIds) },
      { name: "truckIds", kind: "text", value: JSON.stringify(input.truckIds) },
      { name: "plannedStart", kind: "text", value: input.plannedStart },
      { name: "plannedEnd", kind: "text", value: input.plannedEnd },
    ]))[0]);
    if (!raw.success) throw new Error("Invalid SQL automatic planning projection.", { cause: raw.error });
    const row = raw.data;
    const parsedSnapshot = planningSnapshotSchema.safeParse({
      warehouse: row.warehouse ? JSON.parse(row.warehouse) : null,
      drivers: JSON.parse(row.drivers), trucks: JSON.parse(row.trucks), parcels: JSON.parse(row.parcels),
    });
    if (!parsedSnapshot.success) throw new Error("Invalid SQL automatic planning data.", { cause: parsedSnapshot.error });
    const snapshot = parsedSnapshot.data;
    if (!snapshot.warehouse) throw new HttpProblem(404, "WAREHOUSE_NOT_FOUND", "Dépôt introuvable.");
    const fingerprint = hash({ algorithm: "postal-v1", input, snapshot });
    const truncated = snapshot.parcels.length > 100;
    snapshot.parcels = snapshot.parcels.slice(0, 100);
    const proposal = generateAutomaticProposal(input, snapshot);
    return { ...proposal, fingerprint, truncated };
  }

  async preview(input: AutomaticPlanningInput): Promise<AutomaticPlanningProposal> {
    const parsed = automaticPlanningInput.parse(input);
    return this.database.transaction(async (database) => {
      await database.query(lock);
      return this.proposal(database, parsed);
    });
  }

  /**
   * Replays the original response after an uncertain commit, even if the proposals are no longer available.
   * Otherwise rechecks the full preview snapshot under the planning lock and commits every tour or none.
   */
  async commit(actor: Principal, request: z.infer<typeof automaticPlanningCommit>): Promise<{ tourIds: number[] }> {
    const { input, fingerprint, key } = automaticPlanningCommit.parse(request);
    const commandHash = hash({ kind: "automatic-plan", input, fingerprint });
    return this.database.transaction(async (database) => {
      await database.query(lock);
      const identity = [
        { name: "tenantId", kind: "uuid", value: actor.tenantId },
        { name: "objectId", kind: "uuid", value: actor.objectId },
        { name: "key", kind: "uuid", value: key },
      ] as const;
      const cached = await database.query(`SELECT Empreinte AS fingerprint,Resultat AS result
        FROM cockpit.Commandes WITH (UPDLOCK,HOLDLOCK)
        WHERE TenantId = @tenantId AND ObjectId = @objectId AND Portee = 'operations' AND Cle = @key;`, identity);
      if (cached.length) {
        const row = z.object({ fingerprint: z.string(), result: z.string() }).parse(cached[0]);
        const result = committedResult.safeParse(JSON.parse(row.result));
        if (row.fingerprint !== commandHash || !result.success) {
          throw new HttpProblem(409, "IDEMPOTENCY_CONFLICT", "Cette clé a déjà été utilisée pour une autre opération.");
        }
        return { tourIds: result.data.tourIds };
      }
      const proposal = await this.proposal(database, input);
      if (proposal.fingerprint !== fingerprint) {
        throw new HttpProblem(409, "PROPOSAL_STALE", "Les colis ou ressources ont changé. Recalculez la proposition.");
      }
      if (!proposal.tours.length) throw new HttpProblem(409, "EMPTY_PROPOSAL", "Aucune tournée réalisable à créer.");
      const planning = new SqlTourPlanning(database);
      const tourIds: number[] = [];
      for (const tour of proposal.tours) {
        const created = await planning.ensureTour({
          driverId: tour.driverId, truckId: tour.truckId, plannedStart: input.plannedStart, plannedEnd: input.plannedEnd,
        });
        if (created.outcome !== "created") {
          throw new HttpProblem(409, "PROPOSAL_STALE", "Une ressource n’est plus disponible. Aucune tournée créée.");
        }
        const tourId = created.id;
        tourIds.push(tourId);
        await database.query("UPDATE dbo.Tournees SET EntrepotDepartId = @warehouseId WHERE Id = @tourId;", [
          { name: "warehouseId", kind: "int", value: input.warehouseId }, { name: "tourId", kind: "int", value: tourId },
        ]);
        let revision = "0";
        for (const [index, stop] of tour.stops.entries()) {
          const createdStop = await planning.ensureStop(tourId, index + 1, {
            type: "Livraison", address: stop.address, postalCode: stop.postalCode, city: stop.city, country: stop.country,
          });
          if (createdStop.outcome !== "created") throw new Error("Unable to create automatic delivery stop.");
          for (const trackingNumber of stop.trackingNumbers) {
            const result = await runCommand(database, actor, "operations", tourId, {
              key: randomUUID(), revision, kind: "assign", trackingNumber, deliveryStopId: createdStop.id,
            });
            revision = result.revision;
          }
        }
      }
      const result = { kind: "automatic-plan", tourIds };
      await database.query(`INSERT cockpit.Commandes
        (TourneeId,TenantId,ObjectId,Portee,Cle,Empreinte,Resultat)
        VALUES (@tourId,@tenantId,@objectId,'operations',@key,@fingerprint,@result);
        DECLARE @revision bigint = CONVERT(bigint,SCOPE_IDENTITY());
        INSERT cockpit.Outbox(TourneeId,Revision) VALUES (@tourId,@revision);`, [
        ...identity, { name: "tourId", kind: "int", value: tourIds[0]! },
        { name: "fingerprint", kind: "text", value: commandHash },
        { name: "result", kind: "text", value: JSON.stringify(result) },
      ]);
      return { tourIds };
    });
  }
}
