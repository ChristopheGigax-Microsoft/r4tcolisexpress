import { z } from "zod";
import type { PlannedStopInput, PlannedTourInput } from "@r4t/contracts";
import type { SqlParameter, SqlReader } from "./database.js";

const failures = [
  "driver_missing", "driver_inactive", "truck_missing", "resource_busy",
  "tour_missing", "not_planned", "stop_occupied",
] as const;

export type PlanningResult =
  | { outcome: "created" | "existing"; id: number }
  | { outcome: typeof failures[number] };

/** Natural-key PUTs only. No driver provisioning, parcel assignment or load approval. */
export interface TourPlanningCommands {
  ensureTour(input: PlannedTourInput): Promise<PlanningResult>;
  ensureStop(tourId: number, order: number, input: PlannedStopInput): Promise<PlanningResult>;
}

/** Serializes application planning writes; unrelated external SQL writers still need governance. */
export class SqlTourPlanning implements TourPlanningCommands {
  constructor(private readonly database: SqlReader) {}

  private async run(body: string, parameters: SqlParameter[]): Promise<PlanningResult> {
    const rows = await this.database.query(`
      SET XACT_ABORT ON;
      BEGIN TRY
        BEGIN TRANSACTION;
        DECLARE @lock int, @outcome varchar(30), @id int;
        EXEC @lock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TourPlanning.v1',
          @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
        IF @lock < 0 THROW 51020, N'Planning lock unavailable.', 1;
        ${body}
        SELECT @outcome AS outcome, @id AS id;
        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
        THROW;
      END CATCH;`, parameters);
    const result = z.object({
      outcome: z.enum(["created", "existing", ...failures]),
    }).parse(rows[0]);
    return result.outcome === "created" || result.outcome === "existing"
      ? { outcome: result.outcome, id: z.object({ id: z.number().int().positive() }).parse(rows[0]).id }
      : { outcome: result.outcome };
  }

  async ensureTour(input: PlannedTourInput): Promise<PlanningResult> {
    return this.run(`
      DECLARE @active bit, @truck int, @matches int,
        @start datetime2(7) = CONVERT(datetime2(7), @plannedStart, 127),
        @finish datetime2(7) = CONVERT(datetime2(7), @plannedEnd, 127);
      SELECT @active = C07 FROM dbo.Chauffeurs WITH (UPDLOCK, HOLDLOCK) WHERE Id = @driverId;
      SELECT @truck = Id FROM dbo.Camions WITH (UPDLOCK, HOLDLOCK) WHERE Id = @truckId;
      IF @active IS NULL SET @outcome = 'driver_missing';
      ELSE IF @active = 0 SET @outcome = 'driver_inactive';
      ELSE IF @truck IS NULL SET @outcome = 'truck_missing';
      ELSE
      BEGIN
        SELECT @matches = COUNT(*), @id = MIN(Id)
        FROM dbo.Tournees WITH (UPDLOCK, HOLDLOCK)
        WHERE ChauffeurId = @driverId AND CamionId = @truckId
          AND C36 = @start AND C37 = @finish;
        IF @matches > 0 AND (@matches <> 1 OR NOT EXISTS (
          SELECT 1 FROM dbo.Tournees WHERE Id = @id AND C19 = N'Planifiee'
            AND C38 IS NULL AND C39 IS NULL AND EntrepotDepartId IS NULL
        )) SET @outcome = 'resource_busy';
        ELSE IF EXISTS (
          SELECT 1 FROM dbo.Tournees t WITH (UPDLOCK, HOLDLOCK)
          CROSS APPLY (SELECT
            CASE WHEN t.C38 < t.C36 THEN t.C38 ELSE t.C36 END AS starts,
            CASE WHEN t.C19 IN (N'Terminee', N'Annulee') AND t.C38 IS NOT NULL THEN t.C39
              WHEN t.C19 = N'Planifiee' AND t.C38 IS NULL AND t.C39 IS NULL THEN t.C37
              ELSE NULL END AS ends
          ) reservation
          WHERE (t.ChauffeurId = @driverId OR t.CamionId = @truckId)
            AND NOT (t.C19 = N'Annulee' AND t.C38 IS NULL)
            AND (t.Id <> @id OR @id IS NULL)
            AND reservation.starts < @finish AND (reservation.ends IS NULL OR reservation.ends > @start)
        ) SET @outcome = 'resource_busy';
        ELSE IF @matches = 1 SET @outcome = 'existing';
        ELSE
        BEGIN
          INSERT dbo.Tournees (ChauffeurId, CamionId, C36, C37, C19)
            VALUES (@driverId, @truckId, @start, @finish, N'Planifiee');
          SET @id = CONVERT(int, SCOPE_IDENTITY());
          SET @outcome = 'created';
        END;
      END;`, [
      { name: "driverId", kind: "int", value: input.driverId },
      { name: "truckId", kind: "int", value: input.truckId },
      { name: "plannedStart", kind: "text", value: input.plannedStart },
      { name: "plannedEnd", kind: "text", value: input.plannedEnd },
    ]);
  }

  async ensureStop(tourId: number, order: number, input: PlannedStopInput): Promise<PlanningResult> {
    return this.run(`
      DECLARE @tour int, @state nvarchar(30), @actualStart datetime2(7), @actualEnd datetime2(7);
      SELECT @tour = Id, @state = C19, @actualStart = C38, @actualEnd = C39
        FROM dbo.Tournees WITH (UPDLOCK, HOLDLOCK) WHERE Id = @tourId;
      IF @tour IS NULL SET @outcome = 'tour_missing';
      ELSE IF @state <> N'Planifiee' OR @actualStart IS NOT NULL OR @actualEnd IS NOT NULL
        OR EXISTS (SELECT 1 FROM dbo.TentativesLivraison tl WITH (HOLDLOCK)
          JOIN dbo.ColisTournees ct WITH (HOLDLOCK) ON ct.Id = tl.ColisTourneeId
          WHERE ct.TourneeId = @tourId)
        SET @outcome = 'not_planned';
      ELSE
      BEGIN
        SELECT @id = Id FROM dbo.EtapesTournee WITH (UPDLOCK, HOLDLOCK)
          WHERE TourneeId = @tourId AND C25 = @order;
        IF @id IS NOT NULL
        BEGIN
          IF EXISTS (SELECT 1 FROM dbo.EtapesTournee WHERE Id = @id AND C27 IS NULL
            AND CONVERT(varbinary(max), C26) = CONVERT(varbinary(max), @type)
            AND CONVERT(varbinary(max), C21) = CONVERT(varbinary(max), @address)
            AND CONVERT(varbinary(max), C22) = CONVERT(varbinary(max), @postalCode)
            AND CONVERT(varbinary(max), C23) = CONVERT(varbinary(max), @city)
            AND CONVERT(varbinary(max), C24) = CONVERT(varbinary(max), @country))
            SET @outcome = 'existing';
          ELSE SET @outcome = 'stop_occupied';
        END
        ELSE
        BEGIN
          INSERT dbo.EtapesTournee (TourneeId, C25, C26, C21, C22, C23, C24)
            VALUES (@tourId, @order, @type, @address, @postalCode, @city, @country);
          SET @id = CONVERT(int, SCOPE_IDENTITY());
          SET @outcome = 'created';
        END;
      END;`, [
      { name: "tourId", kind: "int", value: tourId },
      { name: "order", kind: "int", value: order },
      ...Object.entries(input).map(([name, value]): SqlParameter => ({ name, kind: "text", value })),
    ]);
  }
}
