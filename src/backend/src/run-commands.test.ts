import { describe, expect, it, vi } from "vitest";
import type { SqlReader } from "./database.js";
import { commandSchema, runCommand, RunCommandProblem } from "./run-commands.js";

const actor = {
  tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  objectId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const envelope = { key: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", revision: "9007199254740993" };
const trackingNumber = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const depositId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

function commandDatabase(result = "{}", revision = "9007199254740995") {
  return { query: vi.fn<SqlReader["query"]>().mockResolvedValue([{ revision, result }]) };
}

describe("command payload", () => {
  it("uses decimal BIGINT revisions and requires both proof fields only for delivery", () => {
    const attempt = { ...envelope, kind: "attempt", trackingNumber };
    expect(commandSchema.safeParse({ ...attempt, outcome: "Livre", recipientName: "  " }).success).toBe(false);
    expect(commandSchema.safeParse({ ...attempt, outcome: "Livre", recipientName: "Nom fictif" }).success).toBe(false);
    expect(commandSchema.safeParse({ ...attempt, outcome: "Absent" }).success).toBe(true);
    expect(commandSchema.safeParse({ ...attempt, outcome: "Absent", depositId }).success).toBe(false);
    expect(commandSchema.parse({
      ...attempt, revision: "9223372036854775807", outcome: "Livre", recipientName: " Nom fictif ", depositId,
    })).toMatchObject({ recipientName: "Nom fictif", depositId });
    for (const invalid of ["01", "9223372036854775808", "1.5", 9007199254740993]) {
      expect(commandSchema.safeParse({ ...attempt, revision: invalid, outcome: "Absent" }).success).toBe(false);
    }
    expect(commandSchema.safeParse({ ...envelope, kind: "reorder", stopIds: [1, 1] }).success).toBe(false);
  });
});

describe("transactional command service", () => {
  it("rejects commands outside the caller scope without opening SQL", async () => {
    const database = commandDatabase();
    await expect(runCommand(database, actor, "driver", 23,
      { ...envelope, kind: "assign", trackingNumber, deliveryStopId: 7 }))
      .rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    await expect(runCommand(database, actor, "operations", 23, { ...envelope, kind: "start" }))
      .rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(database.query).not.toHaveBeenCalled();
  });

  it("binds actor and preconditions, verifies current authorization before replay, and commits before returning", async () => {
    const database = commandDatabase('{"attemptId":77,"proofId":88}');
    const request = { ...envelope, kind: "attempt", trackingNumber, outcome: "Livre",
      recipientName: "D’Essai ' ;", depositId } as const;
    const checkPhoto = vi.fn().mockResolvedValue(true);
    await expect(runCommand(database, actor, "driver", 23, request, checkPhoto))
      .resolves.toEqual({ revision: "9007199254740995", attemptId: 77, proofId: 88 });
    const [sql, parameters] = database.query.mock.calls[0]!;
    expect(sql).toMatch(/sp_getapplock @Resource = N'R4T\.Cockpit\.TourPlanning\.v1'[\s\S]+@LockOwner = 'Transaction'/);
    expect(sql).toMatch(/JOIN dbo\.Chauffeurs[\s\S]+ch\.C07 = 1[\s\S]+JOIN cockpit\.Habilitations[\s\S]+h\.TenantId = @tenantId AND h\.ObjectId = @objectId[\s\S]+FROM cockpit\.Commandes/);
    expect(sql).toMatch(/@cachedTourId <> @tourId OR @cachedFingerprint <> @fingerprint[\s\S]+MAX\(Id\)[\s\S]+@revision <> CONVERT\(bigint, @expectedRevision\)[\s\S]+INSERT dbo\.TentativesLivraison[\s\S]+INSERT cockpit\.Commandes[\s\S]+INSERT cockpit\.Outbox[\s\S]+COMMIT TRANSACTION;[\s\S]+AS revision/);
    expect(sql).toContain("IF XACT_STATE() <> 0 ROLLBACK TRANSACTION");
    expect(sql).not.toContain(request.recipientName);
    expect(checkPhoto).toHaveBeenCalledWith(depositId);
    expect(parameters).toEqual(expect.arrayContaining([
      { name: "tenantId", kind: "uuid", value: actor.tenantId },
      { name: "objectId", kind: "uuid", value: actor.objectId },
      { name: "scope", kind: "text", value: "driver" },
      { name: "key", kind: "uuid", value: envelope.key },
      { name: "expectedRevision", kind: "text", value: envelope.revision },
      { name: "recipientName", kind: "text", value: request.recipientName },
      { name: "depositId", kind: "uuid", value: depositId },
      { name: "photoAvailable", kind: "int", value: 1 },
    ]));
  });

  it("passes a missing photo as a refusal condition only for a new command", async () => {
    const database = commandDatabase('{"attemptId":77,"proofId":88}');
    const request = commandSchema.parse({ ...envelope, kind: "attempt", trackingNumber, outcome: "Livre",
      recipientName: "Réception fictive", depositId });
    const notStored = vi.fn().mockResolvedValue(false);
    await expect(runCommand(database, actor, "driver", 23, request, notStored)).resolves.toMatchObject({ proofId: 88 });
    const [sql, parameters] = database.query.mock.calls[0]!;
    expect(parameters).toContainEqual({ name: "photoAvailable", kind: "int", value: 0 });
    expect(sql).toMatch(/IF @revision IS NOT NULL[\s\S]+@cachedFingerprint <> @fingerprint[\s\S]+ELSE[\s\S]+@photoAvailable <> 1 THROW 52116[\s\S]+INSERT dbo\.TentativesLivraison/);
    database.query.mockRejectedValueOnce({ number: 52116 });
    await expect(runCommand(database, actor, "driver", 23, request, notStored))
      .rejects.toMatchObject({ status: 409, code: "DEPOSIT_UNAVAILABLE" });
  });

  it("binds the transfer origin and refuses a stale source before mutating both tours", async () => {
    const database = commandDatabase();
    database.query.mockRejectedValueOnce({ number: 52121 });
    await expect(runCommand(database, actor, "operations", 23, {
      ...envelope, kind: "assign", trackingNumber, deliveryStopId: 7,
      source: { tourId: 19, revision: "9007199254740991" },
    })).rejects.toMatchObject({ status: 409, code: "SOURCE_REVISION_CONFLICT" });
    const [sql, parameters] = database.query.mock.calls[0]!;
    expect(parameters).toEqual(expect.arrayContaining([
      { name: "sourceTourId", kind: "int", value: 19 },
      { name: "expectedSourceRevision", kind: "text", value: "9007199254740991" },
    ]));
    expect(sql).toMatch(/@sourceTourId <> @oldTourId[\s\S]+MAX\(Id\)[\s\S]+WHERE TourneeId = @oldTourId[\s\S]+THROW 52121[\s\S]+UPDATE cockpit\.Affectations/);
  });

  it("fingerprints normalized body semantics rather than JSON property order", async () => {
    const database = commandDatabase('{"attemptId":77,"proofId":88}');
    const common = { kind: "attempt", outcome: "Livre", ...envelope, depositId } as const;
    await runCommand(database, actor, "driver", 23, {
      ...common, trackingNumber: trackingNumber.toUpperCase(), recipientName: "  Nom fictif  ",
    });
    await runCommand(database, actor, "driver", 23, {
      recipientName: "Nom fictif", trackingNumber, ...common,
    });
    await runCommand(database, actor, "driver", 23, {
      ...common, trackingNumber, recipientName: "Autre nom",
    });
    const hashes = database.query.mock.calls.map(([, parameters]) =>
      parameters?.find(({ name }) => name === "fingerprint")?.value);
    expect(hashes[0]).toMatch(/^[a-f0-9]{64}$/);
    expect(hashes[1]).toBe(hashes[0]);
    expect(hashes[2]).not.toBe(hashes[0]);
  });

  it("binds large permutations without truncating them, retaining unique positive stop order", async () => {
    const database = commandDatabase();
    const stopIds = Array.from({ length: 180 }, (_, index) => 2_147_483_647 - index);
    await runCommand(database, actor, "operations", 23, { ...envelope, kind: "reorder", stopIds });
    const [sql, parameters] = database.query.mock.calls[0]!;
    const fragments = parameters!.filter(({ name }) => name.startsWith("stopIds"));
    expect(fragments).toHaveLength(4);
    expect(fragments.every((fragment) => fragment.kind === "text" && fragment.value.length <= 500)).toBe(true);
    expect(JSON.parse(fragments.map(({ value }) => value).join(""))).toEqual(stopIds);
    expect(sql).not.toContain(String(stopIds[1]));
    expect(sql).toMatch(/OPENJSON[\s\S]+s\.Movable = 0 AND n\.Ordinal <> s\.Ordinal[\s\S]+@maxOrder \+ n\.RowOffset[\s\S]+SET C25 = n\.Ordinal/);
  });

  it("keeps historical assignments and checks measured capacity before allocating or moving cargo", async () => {
    const database = commandDatabase();
    await runCommand(database, actor, "operations", 23,
      { ...envelope, kind: "assign", trackingNumber, deliveryStopId: 7 });
    await runCommand(database, actor, "driver", 23, { ...envelope, kind: "load", trackingNumber });
    await runCommand(database, actor, "driver", 23, { ...envelope, kind: "start" });
    const [assign, load, start] = database.query.mock.calls.map(([sql]) => sql);
    expect(assign).toMatch(/e\.TourneeId = @tourId AND e\.C26 = N'Livraison'[\s\S]+c\.C15[\s\S]+c\.C16[\s\S]+c\.C17[\s\S]+c\.C18/);
    expect(assign).toMatch(/CockpitAffectationId = @oldId OR ColisTourneeId = @oldLinkId[\s\S]+Id = @oldTourId AND C19 = N'Planifiee'[\s\S]+UPDATE cockpit\.Affectations SET FinAt = @now[\s\S]+INSERT cockpit\.Affectations/);
    expect(assign).toMatch(/VALUES \(@affectedSourceTourId, @tenantId, @objectId, @scope, NEWID\(\), @fingerprint, N'\{\}'\)[\s\S]+VALUES \(@affectedSourceTourId, @sourceRevision\)[\s\S]+VALUES \(@tourId, @tenantId, @objectId, @scope, @key, @fingerprint, @result\)/);
    expect(assign).not.toMatch(/DELETE[\s\S]*dbo\.ColisTournees/);
    for (const sql of [assign, load, start]) {
      expect(sql).toMatch(/ORDER BY Version DESC[\s\S]+@fictive = 1[\s\S]+FICTIF - Cockpit[\s\S]+WHERE CamionId = @truckId[\s\S]+@doorWidthMm[\s\S]+SUM\(Kg \* 1000\)[\s\S]+SUM\(L \* W \* H\)/);
      expect(sql).not.toContain("INSERT dbo.HistoriqueColis");
    }
    expect(load).toMatch(/MettreAJourSuiviColis[\s\S]+@C19 = N'EnTransit'[\s\S]+@EntrepotId = NULL, @CamionId = @truckId/);
    expect(start).toMatch(/a\.ChargeAt IS NULL[\s\S]+MettreAJourSuiviColis[\s\S]+@C19 = N'EnLivraison'[\s\S]+C19 = N'EnCours'/);
  });

  it("scopes proof consumption to the current visit, without unloading failed attempts or closing partial visits", async () => {
    const database = commandDatabase('{"attemptId":77}');
    await runCommand(database, actor, "driver", 23, { ...envelope, kind: "attempt", trackingNumber, outcome: "Absent" });
    database.query.mockResolvedValue([{ revision: "9007199254740997", result: "{}" }]);
    await runCommand(database, actor, "driver", 23, { ...envelope, kind: "close", stopId: 7 });
    const [attempt, parameters] = database.query.mock.calls[0]!;
    const [close] = database.query.mock.calls[1]!;
    expect(parameters).not.toEqual(expect.arrayContaining([expect.objectContaining({ name: "depositId" })]));
    expect(attempt).toMatch(/CockpitClotureAt IS NULL ORDER BY C25[\s\S]+@visitArrived IS NULL[\s\S]+EtapeLivraisonId = @visitId/);
    expect(attempt).toMatch(/@outcome = N'Livre' AND NOT EXISTS[\s\S]+ColisId = @parcelId AND TenantId = @tenantId AND ObjectId = @objectId[\s\S]+PreuveId IS NULL AND ExpireAt > SYSUTCDATETIME\(\)[\s\S]+INSERT dbo\.TentativesLivraison/);
    expect(attempt).toMatch(/UPDATE cockpit\.DepotsPhoto SET PreuveId = @proofId[\s\S]+IF @@ROWCOUNT <> 1 THROW 52116[\s\S]+@C19 = N'Livre'[\s\S]+SET DechargeAt = @now WHERE Id = @assignmentId;\s*END\s*ELSE\s*BEGIN\s*INSERT cockpit\.Incidents[\s\S]+N'Replanification'/);
    expect(close).toMatch(/WHERE tl\.CockpitAffectationId = a\.Id[\s\S]+THROW 52117[\s\S]+SET CockpitClotureAt = @now[\s\S]+AND DechargeAt IS NOT NULL[\s\S]+C19 = N'Terminee'/);
  });

  it("binds and scopes delay creation and resolution without changing parcel disposition", async () => {
    const database = commandDatabase();
    const reason = "Circulation fictive ' ;";
    await runCommand(database, actor, "driver", 23, { ...envelope, kind: "delay", minutes: 20, reason });
    await runCommand(database, actor, "driver", 23, { ...envelope, kind: "resolveDelay", incidentId: 47 });
    const [delay, bindings] = database.query.mock.calls[0]!;
    const [resolve, resolutionBindings] = database.query.mock.calls[1]!;
    expect(delay).not.toContain(reason);
    expect(delay).toMatch(/Type = N'Retard' AND ResoluAt IS NULL[\s\S]+DATEADD\(minute, @minutes, @now\)/);
    expect(bindings).toContainEqual({ name: "reason", kind: "text", value: reason });
    expect(resolve).toContain("WHERE Id = @incidentId AND TourneeId = @tourId AND Type = N'Retard' AND ResoluAt IS NULL");
    expect(resolutionBindings).toContainEqual({ name: "incidentId", kind: "int", value: 47 });
  });

  it("translates known SQL refusals without leaking diagnostics or accepting corrupt replay data", async () => {
    const database = commandDatabase();
    const request = { ...envelope, kind: "arrive", stopId: 7 } as const;
    for (const [number, status, code] of [
      [52101, 403, "FORBIDDEN"], [52103, 409, "IDEMPOTENCY_CONFLICT"], [52104, 409, "REVISION_CONFLICT"],
      [52116, 409, "DEPOSIT_UNAVAILABLE"], [2627, 500, "RUN_COMMAND_FAILED"],
    ] as const) {
      database.query.mockRejectedValueOnce({ number, message: "Internal database details" });
      await expect(runCommand(database, actor, "driver", 23, request))
        .rejects.toMatchObject({ status, code, message: expect.not.stringContaining("Internal database details") });
    }
    database.query.mockResolvedValueOnce([{ revision: "9007199254740995", result: '{"recipientName":"private"}' }]);
    await expect(runCommand(database, actor, "driver", 23, request))
      .rejects.toBeInstanceOf(RunCommandProblem);
  });
});
