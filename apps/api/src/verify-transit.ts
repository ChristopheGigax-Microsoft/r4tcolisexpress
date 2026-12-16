import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { AzureCliCredential } from "@azure/identity";
import { z } from "zod";
import { loadConfiguration } from "./config.js";
import { FabricDatabase, type SqlParameter, type SqlReader } from "./database.js";
import { SqlParcelCommands, type TransitCommand } from "./parcel-commands.js";

const senderName = "FICTIF - Cockpit verification transit v1";
const senderEmail = "cockpit-transit-verification-v1@example.invalid";
const labels = ["FICTIF - Cockpit transit A v1", "FICTIF - Cockpit transit B v1"] as const;
const fixtureParameters: SqlParameter[] = [
  { name: "senderName", kind: "text", value: senderName },
  { name: "senderEmail", kind: "text", value: senderEmail },
  { name: "labelA", kind: "text", value: labels[0] },
  { name: "labelB", kind: "text", value: labels[1] },
];
const digest = z.string().regex(/^[A-F0-9]{64}$/);
const fixtureSchema = z.object({
  id: z.number().int().positive(), trackingNumber: z.uuid(), label: z.enum(labels),
  senderId: z.number().int().positive(),
  testWarehouseId: z.number().int().positive(), testTruckId: z.number().int().positive(),
});
type Fixture = z.infer<typeof fixtureSchema>;
type Actor = TransitCommand["actor"];

class VerificationError extends Error {
  readonly sqlNumber: number | null;
  constructor(readonly stage: string, cause: unknown) {
    super(`Transit verification failed: ${stage}.`, { cause });
    const sql = z.object({ number: z.number().int() }).safeParse(cause);
    this.sqlNumber = sql.success ? sql.data.number : null;
  }
}

async function outsideSnapshot(database: SqlReader) {
  const rows = await database.query(`
    WITH ownSenders AS (
      SELECT Id FROM dbo.Expediteurs WHERE C02 = @senderName AND C06 = @senderEmail
    ), ownParcels AS (
      SELECT c.Id FROM dbo.Colis c JOIN ownSenders e ON e.Id = c.ExpediteurId
      WHERE c.C12 IN (@labelA, @labelB)
    )
    SELECT
      (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0) AS tables,
      (SELECT COUNT(*) FROM dbo.Expediteurs WHERE Id NOT IN (SELECT Id FROM ownSenders)) AS senders,
      (SELECT COUNT(*) FROM dbo.Colis WHERE Id NOT IN (SELECT Id FROM ownParcels)) AS parcels,
      (SELECT COUNT(*) FROM dbo.HistoriqueColis WHERE ColisId NOT IN (SELECT Id FROM ownParcels)) AS events,
      CONVERT(varchar(64), HASHBYTES('SHA2_256', (
        SELECT e.* FROM dbo.Expediteurs e WHERE e.Id NOT IN (SELECT Id FROM ownSenders)
        ORDER BY e.Id FOR JSON PATH, INCLUDE_NULL_VALUES)), 2) AS sendersDigest,
      CONVERT(varchar(64), HASHBYTES('SHA2_256', (
        SELECT c.* FROM dbo.Colis c WHERE c.Id NOT IN (SELECT Id FROM ownParcels)
        ORDER BY c.Id FOR JSON PATH, INCLUDE_NULL_VALUES)), 2) AS parcelsDigest,
      CONVERT(varchar(64), HASHBYTES('SHA2_256', (
        SELECT h.* FROM dbo.HistoriqueColis h WHERE h.ColisId NOT IN (SELECT Id FROM ownParcels)
        ORDER BY h.Id FOR JSON PATH, INCLUDE_NULL_VALUES)), 2) AS eventsDigest`,
  fixtureParameters);
  return z.object({
    tables: z.number().int(), senders: z.number().int(), parcels: z.number().int(), events: z.number().int(),
    sendersDigest: digest, parcelsDigest: digest, eventsDigest: digest,
  }).parse(rows[0]);
}

/** Reuses only the exact, visibly fictitious seed; conflicting ownership aborts the transaction. */
async function seed(database: SqlReader): Promise<Fixture[]> {
  await database.query(`
    SET XACT_ABORT ON;
    BEGIN TRY
      BEGIN TRANSACTION;
      DECLARE @lock int, @senderId int,
        @warehouseId int = (SELECT MIN(Id) FROM dbo.Entrepots),
        @truckId int = (SELECT MIN(Id) FROM dbo.Camions);
      EXEC @lock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TransitVerification.v1',
        @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 0;
      IF @lock < 0 THROW 51001, N'Fixture bootstrap is already running.', 1;
      IF @warehouseId IS NULL OR @truckId IS NULL
        THROW 51002, N'Existing warehouse and truck required.', 1;

      IF (SELECT COUNT(*) FROM dbo.Expediteurs WHERE C02 = @senderName OR C06 = @senderEmail) > 1
        THROW 51003, N'Ambiguous fixture sender.', 1;
      IF EXISTS (SELECT 1 FROM dbo.Expediteurs WHERE (C02 = @senderName OR C06 = @senderEmail)
        AND (C02 <> @senderName OR C06 IS NULL OR C06 <> @senderEmail
          OR C21 <> N'1 voie fictive du Cockpit' OR C22 <> N'00000'
          OR C23 <> N'Ville fictive' OR C24 <> N'France' OR C05 IS NOT NULL))
        THROW 51004, N'Fixture sender does not match the authorized seed.', 1;
      SELECT @senderId = Id FROM dbo.Expediteurs WHERE C02 = @senderName AND C06 = @senderEmail;
      IF @senderId IS NULL
      BEGIN
        EXEC dbo.CreerExpediteur @C02 = @senderName, @C21 = N'1 voie fictive du Cockpit',
          @C22 = N'00000', @C23 = N'Ville fictive', @C24 = N'France', @C06 = @senderEmail;
        SELECT @senderId = Id FROM dbo.Expediteurs WHERE C02 = @senderName AND C06 = @senderEmail;
      END;

      IF EXISTS (SELECT 1 FROM dbo.Colis WHERE ExpediteurId = @senderId AND
        (C12 NOT IN (@labelA, @labelB) OR C08 <> 30 OR C09 <> 20 OR C10 <> 10 OR C11 <> 2.5
          OR C15 <> N'2 voie fictive du Cockpit' OR C16 <> N'00000'
          OR C17 <> N'Ville fictive' OR C18 <> N'France' OR C13 IS NOT NULL))
        THROW 51005, N'Unexpected data belongs to the fixture sender.', 1;
      IF EXISTS (SELECT C12 FROM dbo.Colis WHERE ExpediteurId = @senderId GROUP BY C12 HAVING COUNT(*) > 1)
        THROW 51006, N'Duplicate fixture parcels.', 1;
      IF EXISTS (SELECT 1 FROM dbo.ColisTournees ct JOIN dbo.Colis c ON c.Id = ct.ColisId
        WHERE c.ExpediteurId = @senderId)
        THROW 51007, N'Test parcels must not be assigned to operational tours.', 1;

      IF NOT EXISTS (SELECT 1 FROM dbo.Colis WHERE ExpediteurId = @senderId AND C12 = @labelA)
        EXEC dbo.CreerColis @ExpediteurId = @senderId, @C08 = 30, @C09 = 20, @C10 = 10,
          @C11 = 2.5, @C12 = @labelA, @C15 = N'2 voie fictive du Cockpit',
          @C16 = N'00000', @C17 = N'Ville fictive', @C18 = N'France', @EntrepotId = @warehouseId;
      IF NOT EXISTS (SELECT 1 FROM dbo.Colis WHERE ExpediteurId = @senderId AND C12 = @labelB)
        EXEC dbo.CreerColis @ExpediteurId = @senderId, @C08 = 30, @C09 = 20, @C10 = 10,
          @C11 = 2.5, @C12 = @labelB, @C15 = N'2 voie fictive du Cockpit',
          @C16 = N'00000', @C17 = N'Ville fictive', @C18 = N'France', @CamionId = @truckId;
      COMMIT TRANSACTION;
      SELECT 1 AS ready;
    END TRY
    BEGIN CATCH
      IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
      THROW;
    END CATCH;`, fixtureParameters);
  const rows = fixtureSchema.array().length(2).parse(await database.query(`
    SELECT c.Id AS id, CONVERT(varchar(36), c.C01) AS trackingNumber, c.C12 AS label,
      e.Id AS senderId, (SELECT MIN(Id) FROM dbo.Entrepots) AS testWarehouseId,
      (SELECT MIN(Id) FROM dbo.Camions) AS testTruckId
    FROM dbo.Colis c JOIN dbo.Expediteurs e ON e.Id = c.ExpediteurId
    WHERE e.C02 = @senderName AND e.C06 = @senderEmail ORDER BY c.C12`, fixtureParameters));
  assert.equal(new Set(rows.map((row) => row.label)).size, 2);
  return rows;
}

function parameters(fixture: Fixture): SqlParameter[] {
  return [...fixtureParameters,
    { name: "trackingNumber", kind: "uuid", value: fixture.trackingNumber },
    { name: "fixtureId", kind: "int", value: fixture.id },
    { name: "senderId", kind: "int", value: fixture.senderId },
    { name: "label", kind: "text", value: fixture.label }];
}

const ownedParcel = `
  DECLARE @id int, @state nvarchar(30), @warehouse int, @truck int;
  SELECT @id = c.Id, @state = c.C19, @warehouse = c.EntrepotId, @truck = c.CamionId
  FROM dbo.Colis c WITH (UPDLOCK, HOLDLOCK)
  JOIN dbo.Expediteurs e ON e.Id = c.ExpediteurId
  WHERE c.Id = @fixtureId AND c.C01 = @trackingNumber AND c.ExpediteurId = @senderId
    AND c.C12 = @label AND e.C02 = @senderName AND e.C06 = @senderEmail;
  IF @id IS NULL THROW 51008, N'Fixture ownership changed; no mutation permitted.', 1;`;

async function prepare(database: SqlReader, fixture: Fixture, warehouseId: number | null, truckId: number | null) {
  await database.query(`
    SET XACT_ABORT ON;
    BEGIN TRY
      BEGIN TRANSACTION;
      ${ownedParcel}
      IF @state NOT IN (N'Enregistre', N'EnTransit', N'EnLivraison', N'Perdu')
        THROW 51009, N'Fixture used by another scenario; no automatic reset.', 1;
      IF @state = N'EnTransit' OR EXISTS (
        SELECT @warehouse, @truck EXCEPT SELECT @desiredWarehouse, @desiredTruck)
      BEGIN
        DECLARE @preparationState nvarchar(30) =
          CASE WHEN @state = N'EnTransit' THEN N'EnLivraison' ELSE @state END;
        EXEC dbo.MettreAJourSuiviColis @ColisId = @id, @C19 = @preparationState,
          @EntrepotId = @desiredWarehouse, @CamionId = @desiredTruck,
          @C29 = N'Essai technique autorise : preparation du colis fictif dedie.';
      END;
      COMMIT TRANSACTION;
      SELECT 1 AS ready;
    END TRY
    BEGIN CATCH
      IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
      THROW;
    END CATCH;`, [...parameters(fixture),
    { name: "desiredWarehouse", kind: "int", value: warehouseId },
    { name: "desiredTruck", kind: "int", value: truckId }]);
}

async function history(database: SqlReader, fixture: Fixture, throughId?: string) {
  const scope = throughId === undefined ? "" : "AND h.Id <= CONVERT(bigint, @throughId)";
  const queryParameters = parameters(fixture);
  if (throughId !== undefined) queryParameters.push({ name: "throughId", kind: "text", value: throughId });
  const rows = await database.query(`
    SELECT (SELECT COUNT(*) FROM dbo.HistoriqueColis h WHERE h.ColisId = @fixtureId ${scope}) AS count,
      (SELECT CONVERT(varchar(20), MAX(h.Id)) FROM dbo.HistoriqueColis h
        WHERE h.ColisId = @fixtureId ${scope}) AS lastId,
      CONVERT(varchar(64), HASHBYTES('SHA2_256', (
        SELECT h.* FROM dbo.HistoriqueColis h WHERE h.ColisId = @fixtureId ${scope}
        ORDER BY h.Id FOR JSON PATH, INCLUDE_NULL_VALUES)), 2) AS digest`, queryParameters);
  return z.object({ count: z.number().int(), lastId: z.string().regex(/^\d+$/), digest }).parse(rows[0]);
}

async function transition(database: SqlReader, fixture: Fixture, actor: Actor,
  warehouseId: number | null, truckId: number | null) {
  await prepare(database, fixture, warehouseId, truckId);
  const commands = new SqlParcelCommands(database);
  const before = await commands.current(fixture.trackingNumber);
  assert.ok(before && before.id === fixture.id && before.senderId === fixture.senderId);
  const previousHistory = await history(database, fixture);
  const command: TransitCommand = {
    trackingNumber: fixture.trackingNumber, expectedVersion: before.version,
    reason: "Essai technique autorise sur colis fictif dedie", actor,
  };
  const result = await commands.moveToTransit(command);
  assert.equal(result.outcome, "updated");
  if (result.outcome !== "updated") throw new Error("Expected an updated test parcel.");
  assert.equal(result.parcel.state, "EnTransit");
  assert.equal(result.parcel.warehouseId, warehouseId);
  assert.equal(result.parcel.truckId, truckId);
  assert.equal((await history(database, fixture)).count, previousHistory.count + 1);
  assert.deepEqual(await history(database, fixture, previousHistory.lastId), previousHistory);
  const after = await history(database, fixture);
  assert.equal((await commands.moveToTransit(command)).outcome, "conflict");
  assert.equal((await commands.moveToTransit({ ...command, expectedVersion: result.parcel.version })).outcome, "unchanged");
  assert.deepEqual(await history(database, fixture), after);
}

/** Each probe rolls back, even when the expected trigger rejection is absent. Identity gaps remain possible. */
async function rollbackProbe(database: SqlReader, fixture: Fixture, refusal: boolean) {
  const commands = new SqlParcelCommands(database);
  const before = await commands.current(fixture.trackingNumber);
  const previousHistory = await history(database, fixture);
  const rows = await database.query(`
    SET XACT_ABORT ON;
    BEGIN TRY
      BEGIN TRANSACTION;
      ${ownedParcel}
      IF @state <> N'EnTransit' THROW 51010, N'Fixture changed before rollback probe.', 1;
      DECLARE @target nvarchar(30) = CASE WHEN @probe = N'refusal' THEN N'Annule' ELSE N'EnLivraison' END;
      EXEC dbo.MettreAJourSuiviColis @ColisId = @id, @C19 = @target,
        @EntrepotId = @warehouse, @CamionId = @truck,
        @C29 = N'Essai technique : cet evenement doit etre annule par rollback.';
      THROW 51090, N'Intentional rollback probe.', 1;
    END TRY
    BEGIN CATCH
      IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
      IF (@probe = N'refusal' AND ERROR_NUMBER() <> 50003)
        OR (@probe = N'rollback' AND ERROR_NUMBER() <> 51090) THROW;
      SELECT ERROR_NUMBER() AS errorNumber;
    END CATCH;`, [...parameters(fixture),
    { name: "probe", kind: "text", value: refusal ? "refusal" : "rollback" }]);
  assert.equal(z.object({ errorNumber: z.number() }).parse(rows[0]).errorNumber, refusal ? 50003 : 51090);
  assert.deepEqual(await commands.current(fixture.trackingNumber), before);
  assert.deepEqual(await history(database, fixture), previousHistory);
}

/**
 * Defaults to a connection-free plan. Apply requires the exact configured local CLI SQL target.
 * Writes only the dedicated seed and its history; earlier committed fixture events are never cleaned up.
 */
export async function verifyTransit(args: string[], environment: NodeJS.ProcessEnv) {
  let stage = "arguments";
  try {
    const { values } = parseArgs({ args, strict: true, options: {
      apply: { type: "boolean", default: false }, help: { type: "boolean", default: false },
      server: { type: "string" }, database: { type: "string" },
    } });
    if (!values.apply || values.help) {
      return { status: "planned", mode: "no-connection", senders: 1, parcels: 2,
        writes: "Only with --apply --server EXACT_SERVER --database EXACT_DATABASE",
        checks: ["locations", "single-history", "stale-version", "two-session-race", "rollback", "SQL-transition"] };
    }
    stage = "configuration";
    const configuration = loadConfiguration(environment);
    stage = "target";
    assert.ok(values.server && values.database && configuration.auth &&
      values.server.toLowerCase() === configuration.sql.server.toLowerCase() &&
      values.database === configuration.sql.database && configuration.sql.authMode === "azure-cli");
    stage = "operator";
    const credential = new AzureCliCredential({ tenantId: configuration.auth.tenantId });
    const access = await credential.getToken("https://graph.microsoft.com/.default");
    const response = await fetch("https://graph.microsoft.com/v1.0/me?$select=id", {
      headers: { Authorization: `Bearer ${access.token}` }, signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("Operator identity unavailable.");
    const operator = z.object({ id: z.uuid() }).parse(await response.json());
    const actor: Actor = {
      tenantId: configuration.auth.tenantId, objectId: operator.id, requestId: randomUUID(),
    };
    const database = new FabricDatabase(configuration.sql);
    const concurrent = new FabricDatabase(configuration.sql);
    try {
      stage = "outside-snapshot-before";
      const before = await outsideSnapshot(database);
      stage = "seed";
      const fixtures = await seed(database);
      const [a, b] = fixtures;
      assert.ok(a && b);
      stage = "warehouse-location-and-repeat";
      await transition(database, a, actor, a.testWarehouseId, null);
      stage = "empty-location-and-repeat";
      await transition(database, a, { ...actor, requestId: randomUUID() }, null, null);
      stage = "truck-location-and-repeat";
      await transition(database, b, { ...actor, requestId: randomUUID() }, null, b.testTruckId);

      stage = "two-session-race";
      await prepare(database, b, null, b.testTruckId);
      const commands = new SqlParcelCommands(database);
      const current = await commands.current(b.trackingNumber);
      assert.ok(current && current.id === b.id && current.senderId === b.senderId);
      const previousHistory = await history(database, b);
      const session = z.object({ id: z.number().int() });
      const [left, right] = await Promise.all([
        database.query("SELECT @@SPID AS id"), concurrent.query("SELECT @@SPID AS id"),
      ]);
      assert.notEqual(session.parse(left[0]).id, session.parse(right[0]).id);
      const command: TransitCommand = {
        trackingNumber: b.trackingNumber, expectedVersion: current.version,
        reason: "Essai concurrent autorise sur colis fictif dedie", actor,
      };
      const outcomes = await Promise.all([
        commands.moveToTransit({ ...command, actor: { ...actor, requestId: randomUUID() } }),
        new SqlParcelCommands(concurrent).moveToTransit({
          ...command, actor: { ...actor, requestId: randomUUID() },
        }),
      ]);
      assert.deepEqual(outcomes.map((item) => item.outcome).sort(), ["conflict", "updated"]);
      assert.equal((await history(database, b)).count, previousHistory.count + 1);
      assert.deepEqual(await history(database, b, previousHistory.lastId), previousHistory);

      stage = "transaction-rollback";
      await rollbackProbe(database, b, false);
      stage = "SQL-transition-refusal";
      await rollbackProbe(database, b, true);
      stage = "seed-reuse";
      assert.deepEqual(await seed(database), fixtures);
      stage = "outside-snapshot-after";
      assert.deepEqual(await outsideSnapshot(database), before);
      return {
        status: "passed", mode: "dedicated-sql-fixtures", outsideUnchanged: true,
        outsideFixtures: { parcels: before.parcels, events: before.events, senders: before.senders, tables: before.tables },
        distinctSqlSessions: true,
        fixtures: fixtures.map(({ id, trackingNumber }) => ({ id, trackingNumber })),
        checks: ["warehouse/truck/null", "one-event", "old-history-preserved", "stale-conflict",
          "fresh-noop", "two-session-race", "procedure-trigger-rollback", "SQL-transition-refusal", "seed-reuse"],
        employeeLogin: "not-tested", networkInterruption: "not-simulated",
      };
    } finally {
      await Promise.all([database.close(), concurrent.close()]);
    }
  } catch (error) {
    throw new VerificationError(stage, error);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void verifyTransit(process.argv.slice(2), process.env).then((result) => {
    console.info(JSON.stringify(result));
  }).catch((error: unknown) => {
    console.error(JSON.stringify({
      status: "failed", stage: error instanceof VerificationError ? error.stage : "unknown",
      sqlNumber: error instanceof VerificationError ? error.sqlNumber : null,
      message: "Verification stopped. Dedicated fixture writes may remain; no automatic cleanup.",
    }));
    process.exitCode = 1;
  });
}
