import { z } from "zod";
import { parcelStates, type VersionedParcel } from "@r4t/contracts";
import type { SqlReader, SqlParameter } from "./database.js";

const versionedParcel = z.object({
  id: z.number().int().positive(), trackingNumber: z.uuid(), state: z.enum(parcelStates),
  senderId: z.number().int().positive(), warehouseId: z.number().int().positive().nullable(),
  truckId: z.number().int().positive().nullable(), version: z.string().regex(/^[A-F0-9]{64}$/),
});

export type TransitResult =
  | { outcome: "updated" | "unchanged"; parcel: VersionedParcel }
  | { outcome: "not_found" | "conflict" | "transition_refused" | "managed_by_tour" };

export interface TransitCommand {
  trackingNumber: string;
  expectedVersion: string;
  reason: string;
  /** Verified Entra identifiers and server-generated request ID, never taken from the body. */
  actor: { tenantId: string; objectId: string; requestId: string };
}

/** Repeated stale commands conflict without writing; a lost response requires a fresh read. */
export interface ParcelCommands {
  current(trackingNumber: string): Promise<VersionedParcel | null>;
  moveToTransit(command: TransitCommand): Promise<TransitResult>;
}

const columns = `c.Id AS id, CONVERT(varchar(36), c.C01) AS trackingNumber,
  c.C19 AS state, c.ExpediteurId AS senderId, c.EntrepotId AS warehouseId, c.CamionId AS truckId`;
const fingerprint = `CONVERT(varchar(64), HASHBYTES('SHA2_256', (
  SELECT c.*, (
    SELECT CONVERT(varchar(20), MAX(h.Id)) FROM dbo.HistoriqueColis h WITH (HOLDLOCK)
    WHERE h.ColisId = c.Id
  ) AS latestHistoryId
  FOR JSON PATH, INCLUDE_NULL_VALUES, WITHOUT_ARRAY_WRAPPER
)), 2)`;

/** Collaborates with the journey lock when enabled; status history remains owned by the SQL trigger. */
export class SqlParcelCommands implements ParcelCommands {
  constructor(private readonly database: SqlReader, private readonly journeyEnabled = false) {}

  async current(trackingNumber: string): Promise<VersionedParcel | null> {
    const rows = await this.database.query(`
      SELECT ${columns}, ${fingerprint} AS version
      FROM dbo.Colis c WHERE c.C01 = @trackingNumber`,
    [{ name: "trackingNumber", kind: "uuid", value: trackingNumber }]);
    return rows.length === 0 ? null : versionedParcel.parse(rows[0]);
  }

  async moveToTransit(command: TransitCommand): Promise<TransitResult> {
    const parameters: SqlParameter[] = [
      { name: "trackingNumber", kind: "uuid", value: command.trackingNumber },
      { name: "expectedVersion", kind: "text", value: command.expectedVersion },
      { name: "comment", kind: "text", value:
        `Passage en transit. Motif : ${command.reason}\nActeur Entra : ${command.actor.tenantId}/${command.actor.objectId}\nRéférence : ${command.actor.requestId}` },
    ];
    const rows = await this.database.query(`
      SET XACT_ABORT ON;
      BEGIN TRY
        BEGIN TRANSACTION;
        ${this.journeyEnabled ? `DECLARE @lock int;
          EXEC @lock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TourPlanning.v1',
            @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 4000;
          IF @lock < 0 THROW 51100, N'Cockpit route write lock unavailable.', 1;` : ""}
        DECLARE @id int, @state nvarchar(30), @warehouseId int, @truckId int,
          @actualVersion varchar(64), @outcome varchar(30);
        SELECT @id = c.Id, @state = c.C19, @warehouseId = c.EntrepotId,
          @truckId = c.CamionId, @actualVersion = ${fingerprint}
        FROM dbo.Colis c WITH (UPDLOCK, HOLDLOCK) WHERE c.C01 = @trackingNumber;

        IF @id IS NULL SET @outcome = 'not_found';
        ELSE IF @actualVersion <> @expectedVersion SET @outcome = 'conflict';
        ELSE IF @state = N'EnTransit' SET @outcome = 'unchanged';
        ${this.journeyEnabled ? `ELSE IF EXISTS (
          SELECT 1 FROM cockpit.Affectations WITH (HOLDLOCK) WHERE ColisId = @id AND FinAt IS NULL
        ) SET @outcome = 'managed_by_tour';` : ""}
        ELSE IF @state NOT IN (N'Enregistre', N'EnLivraison', N'Perdu')
          SET @outcome = 'transition_refused';
        ELSE
        BEGIN
          EXEC dbo.MettreAJourSuiviColis @ColisId = @id, @C19 = N'EnTransit',
            @EntrepotId = @warehouseId, @CamionId = @truckId, @C29 = @comment;
          SET @outcome = 'updated';
        END;

        IF @outcome IN ('updated', 'unchanged')
          SELECT @outcome AS outcome, ${columns}, ${fingerprint} AS version
          FROM dbo.Colis c WHERE c.Id = @id;
        ELSE SELECT @outcome AS outcome;
        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
        THROW;
      END CATCH;`, parameters);
    const row = z.object({
      outcome: z.enum(["updated", "unchanged", "not_found", "conflict", "transition_refused", "managed_by_tour"]),
    }).parse(rows[0]);
    return row.outcome === "updated" || row.outcome === "unchanged"
      ? { outcome: row.outcome, parcel: versionedParcel.parse(rows[0]) }
      : { outcome: row.outcome };
  }
}
