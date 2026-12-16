import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { loadConfiguration } from "./config.js";
import { FabricDatabase, type SqlParameter, type SqlReader } from "./database.js";
import { SqlTourPlanning } from "./tour-planning.js";
import type { PlannedStopInput, PlannedTourInput } from "@r4t/contracts";

const names = ["FICTIF - Cockpit planning A v1", "FICTIF - Cockpit planning B v1"] as const;
const fixtureParameters: SqlParameter[] = [
  { name: "nameA", kind: "text", value: names[0] }, { name: "nameB", kind: "text", value: names[1] },
  { name: "phoneA", kind: "text", value: "+33 1 99 00 01 03" },
  { name: "phoneB", kind: "text", value: "+33 1 99 00 01 04" },
];
const ownDrivers = "SELECT Id FROM dbo.Chauffeurs WHERE C02 IN (@nameA, @nameB)";
const ownTours = `SELECT Id FROM dbo.Tournees WHERE ChauffeurId IN (${ownDrivers})`;
const success = z.object({ id: z.number().int().positive(), outcome: z.enum(["created", "existing"]) });
const step: PlannedStopInput = { type: "Livraison", address: "Etape fictive du Cockpit",
  postalCode: "00000", city: "Ville fictive", country: "France" };
const slot = { plannedStart: "2035-01-15T10:00:00.000Z", plannedEnd: "2035-01-15T11:00:00.000Z" };

class PlanningVerificationError extends Error {
  constructor(readonly stage: string, cause: unknown) {
    super("Planning verification stopped.", { cause });
  }
}

async function snapshot(database: SqlReader) {
  const tables = [
    ["Colis", ""], ["Expediteurs", ""], ["HistoriqueColis", ""], ["Camions", ""], ["Entrepots", ""],
    ["Chauffeurs", `WHERE Id NOT IN (${ownDrivers})`],
    ["Tournees", `WHERE Id NOT IN (${ownTours})`],
    ["EtapesTournee", `WHERE TourneeId NOT IN (${ownTours})`],
    ["ColisTournees", ""], ["TentativesLivraison", ""], ["PreuvesLivraison", ""],
  ] as const;
  const digests: Record<string, string> = {};
  for (const [table, predicate] of tables) {
    const rows = await database.query(`SELECT CONVERT(varchar(64), HASHBYTES('SHA2_256', COALESCE((
      SELECT * FROM dbo.${table} ${predicate} ORDER BY Id FOR JSON PATH, INCLUDE_NULL_VALUES), N'[]')), 2) AS digest`,
    fixtureParameters);
    digests[table] = z.object({ digest: z.string().regex(/^[A-F0-9]{64}$/) }).parse(rows[0]).digest;
  }
  return digests;
}

async function seed(database: SqlReader) {
  await database.query(`
    SET XACT_ABORT ON;
    BEGIN TRY
      BEGIN TRANSACTION;
      DECLARE @lock int;
      EXEC @lock = sys.sp_getapplock @Resource = N'R4T.Cockpit.PlanningVerification.v1',
        @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 0;
      IF @lock < 0 THROW 51030, N'Fixture bootstrap busy.', 1;
      IF EXISTS (SELECT C02 FROM dbo.Chauffeurs WHERE C02 IN (@nameA, @nameB)
        GROUP BY C02 HAVING COUNT(*) > 1)
        OR EXISTS (SELECT 1 FROM dbo.Chauffeurs WHERE C02 IN (@nameA, @nameB)
          AND (C04 <> N'Essai fictif' OR C06 IS NULL OR C07 <> 1
            OR (C02 = @nameA AND (C05 NOT IN (N'FICTIF-A',@phoneA) OR C06 <> N'cockpit-planning-a@example.invalid'))
            OR (C02 = @nameB AND (C05 NOT IN (N'FICTIF-B',@phoneB) OR C06 <> N'cockpit-planning-b@example.invalid'))))
        THROW 51031, N'Fixture driver ownership mismatch.', 1;
      IF EXISTS (SELECT 1 FROM dbo.Chauffeurs
        WHERE ((C06 = N'cockpit-planning-a@example.invalid' OR C05 IN (N'FICTIF-A',@phoneA)) AND C02 <> @nameA)
           OR ((C06 = N'cockpit-planning-b@example.invalid' OR C05 IN (N'FICTIF-B',@phoneB)) AND C02 <> @nameB))
        THROW 51032, N'Ambiguous fixture identity.', 1;
      IF NOT EXISTS (SELECT 1 FROM dbo.Chauffeurs WHERE C02 = @nameA)
        INSERT dbo.Chauffeurs (C02,C04,C05,C06) VALUES
          (@nameA,N'Essai fictif',@phoneA,N'cockpit-planning-a@example.invalid');
      IF NOT EXISTS (SELECT 1 FROM dbo.Chauffeurs WHERE C02 = @nameB)
        INSERT dbo.Chauffeurs (C02,C04,C05,C06) VALUES
          (@nameB,N'Essai fictif',@phoneB,N'cockpit-planning-b@example.invalid');
      IF EXISTS (SELECT 1 FROM dbo.Tournees WHERE ChauffeurId IN (${ownDrivers})
        AND (ChauffeurId <> (SELECT Id FROM dbo.Chauffeurs WHERE C02 = @nameA)
          OR CamionId <> (SELECT MIN(Id) FROM dbo.Camions)
          OR C19 <> N'Planifiee' OR C38 IS NOT NULL OR C39 IS NOT NULL OR EntrepotDepartId IS NOT NULL
          OR C37 IS NULL OR C36 NOT IN ('2035-01-15T10:00:00', '2035-01-15T11:00:00')
          OR C37 <> DATEADD(hour, 1, C36)))
        OR EXISTS (SELECT 1 FROM dbo.ColisTournees WHERE TourneeId IN (${ownTours}))
        THROW 51033, N'Fixture tours used by another scenario.', 1;
      IF EXISTS (SELECT C36 FROM dbo.Tournees WHERE ChauffeurId IN (${ownDrivers})
        GROUP BY C36 HAVING COUNT(*) > 1)
        OR EXISTS (SELECT 1 FROM dbo.EtapesTournee e JOIN dbo.Tournees t ON t.Id = e.TourneeId
          WHERE t.Id IN (${ownTours}) AND (t.C36 <> '2035-01-15T10:00:00'
            OR e.C25 NOT IN (1,2) OR e.C27 IS NOT NULL
            OR (e.C25 = 1 AND e.C26 <> N'Livraison') OR (e.C25 = 2 AND e.C26 <> N'Collecte')
            OR e.C21 <> N'Etape fictive du Cockpit' OR e.C22 <> N'00000'
            OR e.C23 <> N'Ville fictive' OR e.C24 <> N'France'))
        THROW 51035, N'Unexpected fixture stops or duplicate tours.', 1;
      COMMIT;
      SELECT 1 AS ready;
    END TRY
    BEGIN CATCH
      IF XACT_STATE() <> 0 ROLLBACK;
      THROW;
    END CATCH;`, fixtureParameters);
  const drivers = z.array(z.object({ id: z.number().int().positive(), name: z.string() })).length(2)
    .parse(await database.query(`SELECT Id AS id, C02 AS name FROM dbo.Chauffeurs
      WHERE C02 IN (@nameA,@nameB) ORDER BY C02`, fixtureParameters));
  const trucks = z.array(z.object({ id: z.number().int().positive() })).min(2)
    .parse(await database.query("SELECT Id AS id FROM dbo.Camions ORDER BY Id"));
  return { a: drivers[0]!.id, b: drivers[1]!.id, truckA: trucks[0]!.id, truckB: trucks[1]!.id };
}

/** Runs a modified fixture state and the real command inside one outer transaction, always rolled back. */
function probe(database: SqlReader, mutation: string, parameters: SqlParameter[]): SqlReader {
  return { query: (text, values = []) => database.query(`
    SET XACT_ABORT ON;
    BEGIN TRY
      BEGIN TRANSACTION;
      ${mutation}
      ${text}
      IF XACT_STATE() <> 0 ROLLBACK;
    END TRY
    BEGIN CATCH
      IF XACT_STATE() <> 0 ROLLBACK;
      THROW;
    END CATCH;`, [...values, ...parameters]) };
}

/** Defaults to a connection-free plan. Apply only targets explicitly approved reusable 2035 fixtures. */
export async function verifyPlanning(args: string[], environment: NodeJS.ProcessEnv) {
  let stage = "arguments";
  try {
  const { values } = parseArgs({ args, strict: true, options: {
    apply: { type: "boolean", default: false }, help: { type: "boolean", default: false },
    server: { type: "string" }, database: { type: "string" },
  } });
  if (!values.apply || values.help) return { status: "planned", mode: "no-connection",
    fixtures: "two fictitious drivers, two empty 2035 tours, two stops; --apply and exact SQL target required" };
  stage = "configuration";
  const configuration = loadConfiguration(environment);
  stage = "target";
  assert.ok(values.server && values.database && configuration.sql.authMode === "azure-cli"
    && values.server.toLowerCase() === configuration.sql.server.toLowerCase()
    && values.database === configuration.sql.database, "Exact Azure CLI SQL target required.");
  const database = new FabricDatabase(configuration.sql);
  const other = new FabricDatabase(configuration.sql);
  try {
    stage = "snapshot-before";
    const before = await snapshot(database);
    stage = "seed";
    const fixtures = await seed(database);
    const commands = new SqlTourPlanning(database);
    const rival = new SqlTourPlanning(other);
    const tour: PlannedTourInput = { driverId: fixtures.a, truckId: fixtures.truckA, ...slot };
    stage = "concurrent-tour";
    const results = await Promise.all([commands.ensureTour(tour), rival.ensureTour(tour)]);
    const parsed = results.map((item) => success.parse(item));
    assert.equal(new Set(parsed.map((item) => item.id)).size, 1);
    assert.ok(parsed.filter((item) => item.outcome === "created").length <= 1);
    const id = parsed[0]!.id;
    stage = "resource-conflicts";
    assert.equal((await commands.ensureTour({ ...tour, truckId: fixtures.truckB })).outcome, "resource_busy");
    assert.equal((await commands.ensureTour({ ...tour, driverId: fixtures.b })).outcome, "resource_busy");
    stage = "adjacent-window";
    const adjacent = success.parse(await commands.ensureTour({ ...tour,
      plannedStart: slot.plannedEnd, plannedEnd: "2035-01-15T12:00:00.000Z" }));
    assert.notEqual(adjacent.id, id);

    stage = "stops";
    const stops = await Promise.all([commands.ensureStop(id, 1, step), rival.ensureStop(id, 1, step)]);
    const stopIds = stops.map((item) => success.parse(item).id);
    assert.equal(new Set(stopIds).size, 1);
    const secondStop = success.parse(await commands.ensureStop(id, 2, { ...step, type: "Collecte" }));
    assert.notEqual(secondStop.id, stopIds[0]);
    assert.equal((await commands.ensureStop(id, 1, { ...step, city: "Autre ville fictive" })).outcome, "stop_occupied");

    const fixtureState = async () => database.query(`SELECT t.*, (
      SELECT e.* FROM dbo.EtapesTournee e WHERE e.TourneeId = t.Id
      ORDER BY e.C25 FOR JSON PATH, INCLUDE_NULL_VALUES) AS steps
      FROM dbo.Tournees t WHERE Id IN (${ownTours}) ORDER BY Id`, fixtureParameters);
    const original = await fixtureState();
    const guard = `IF NOT EXISTS (SELECT 1 FROM dbo.Tournees WITH (UPDLOCK,HOLDLOCK)
      WHERE Id = @fixtureTour AND ChauffeurId = @fixtureDriver AND C19 = N'Planifiee'
        AND C38 IS NULL AND C39 IS NULL AND C36 = '2035-01-15T10:00:00'
        AND C37 = '2035-01-15T11:00:00') THROW 51034, N'Fixture changed.', 1;`;
    const parameters: SqlParameter[] = [
      { name: "fixtureTour", kind: "int", value: id },
      { name: "fixtureDriver", kind: "int", value: fixtures.a },
    ];
    const future = { ...tour, driverId: fixtures.b,
      plannedStart: "2035-01-16T10:00:00.000Z", plannedEnd: "2035-01-16T11:00:00.000Z" };
    stage = "rollback-probes";
    for (const mutation of [
      "C37 = NULL", "C19 = N'EnCours', C38 = C36", "C19 = N'Terminee', C38 = C36",
      "C19 = N'Annulee', C38 = C36",
      "C19 = N'EnCours', C38 = C36, C39 = C37", "C38 = C36, C39 = C37",
    ]) {
      const testing = new SqlTourPlanning(probe(database, `${guard}
        UPDATE dbo.Tournees SET ${mutation} WHERE Id = @fixtureTour;`, parameters));
      assert.equal((await testing.ensureTour(future)).outcome, "resource_busy");
      assert.deepEqual(await fixtureState(), original);
    }
    const cancelled = new SqlTourPlanning(probe(database,
      `${guard} UPDATE dbo.Tournees SET C19 = N'Annulee' WHERE Id = @fixtureTour;`, parameters));
    success.parse(await cancelled.ensureTour({ ...tour, driverId: fixtures.b }));
    for (const state of ["Terminee", "Annulee"]) {
      const closed = new SqlTourPlanning(probe(database, `${guard}
        UPDATE dbo.Tournees SET C19 = N'${state}', C38 = C36, C39 = C37 WHERE Id = @fixtureTour;`, parameters));
      success.parse(await closed.ensureTour(future));
      assert.deepEqual(await fixtureState(), original);
    }
    const inactive = new SqlTourPlanning(probe(database, `${guard}
      UPDATE dbo.Chauffeurs SET C07 = 0 WHERE Id = @fixtureDriver;`, parameters));
    assert.equal((await inactive.ensureTour(tour)).outcome, "driver_inactive");
    const started = new SqlTourPlanning(probe(database, `${guard}
      UPDATE dbo.Tournees SET C19 = N'EnCours', C38 = C36 WHERE Id = @fixtureTour;`, parameters));
    assert.equal((await started.ensureStop(id, 3, step)).outcome, "not_planned");
    assert.deepEqual(await fixtureState(), original);
    stage = "snapshot-after";
    assert.deepEqual(await seed(database), fixtures);
    assert.deepEqual(await snapshot(database), before);
    assert.equal(original.length, 2);
    return { status: "passed", mode: "dedicated-sql-fixtures", fixtures,
      tours: [id, adjacent.id], stops: [stopIds[0], secondStop.id],
      checks: ["concurrent-natural-key", "driver/truck-conflict", "adjacent-window", "unknown-end",
        "started/closed/cancelled", "inconsistent-actuals", "inactive-driver", "stop-no-overwrite",
        "probe-rollback", "outside-unchanged"],
      employeeLogin: "not-tested", loadFeasibility: "not-validated" };
  } finally { await Promise.all([database.close(), other.close()]); }
  } catch (error) {
    throw new PlanningVerificationError(stage, error);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void verifyPlanning(process.argv.slice(2), process.env).then((result) => console.info(JSON.stringify(result)))
    .catch((error: unknown) => {
      const sql = z.object({ number: z.number().int() }).safeParse(
        error instanceof PlanningVerificationError ? error.cause : error);
      console.error(JSON.stringify({ status: "failed",
        stage: error instanceof PlanningVerificationError ? error.stage : "unknown",
        sqlNumber: sql.success ? sql.data.number : null,
        message: "Planning verification stopped. Committed fixtures may remain; no automatic deletion." }));
      process.exitCode = 1;
    });
}
