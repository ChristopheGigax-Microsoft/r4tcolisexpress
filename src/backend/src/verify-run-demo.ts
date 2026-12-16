import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { z } from "zod";
import type { Principal } from "./authentication.js";
import { loadConfiguration } from "./config.js";
import { FabricDatabase } from "./database.js";
import { SqlParcelCommands } from "./parcel-commands.js";
import { PrivateMediaVault } from "./private-media.js";
import { commandSchema, runCommand, RunCommandProblem } from "./run-commands.js";
import { SqlRunReader } from "./run-reader.js";

const { values } = parseArgs({ options: {
  verify: { type: "boolean" }, server: { type: "string" }, database: { type: "string" },
  "demo-object-id": { type: "string" },
} });

if (!values.verify) {
  console.info("Dry run: confirm the seeded Fabric Hackathon target and the mapped demo account.");
} else {
  const { sql, auth, simulation } = loadConfiguration(process.env);
  if (!auth || !simulation || sql.authMode !== "azure-cli" || values.server?.toLowerCase() !== sql.server.toLowerCase() ||
      values.database !== sql.database || !sql.server.toLowerCase().endsWith(".database.fabric.microsoft.com")) {
    throw new Error("Explicit Fabric Hackathon target, Entra configuration and simulation required.");
  }
  const driver: Principal = { tenantId: auth.tenantId, objectId: z.uuid().parse(values["demo-object-id"]), roles: [] };
  const operator: Principal = { ...driver, roles: ["Operations", "ProofReader"] };
  const other: Principal = { ...driver, objectId: randomUUID() };
  const database = new FabricDatabase(sql);
  const media = await mkdtemp(join(tmpdir(), "r4t-run-verification-"));
  try {
    const manifest = z.array(z.object({ tourId: z.number(), stopId: z.number(), order: z.number(),
      trackingNumber: z.uuid(), absent: z.boolean() })).length(8).parse(await database.query(`
      SELECT t.Id AS tourId, e.Id AS stopId, e.C25 AS [order],
        CONVERT(varchar(36),c.C01) AS trackingNumber,
        CAST(IIF(c.C12 = N'FICTIF - Cockpit transit B v1',1,0) AS bit) AS absent
      FROM dbo.Colis c JOIN dbo.Expediteurs ex ON ex.Id = c.ExpediteurId
      JOIN dbo.Camions vehicle ON vehicle.C03 = N'FICTIF-R4T-P07'
        AND vehicle.C02 = N'FICTIF - Cockpit petit fourgon P07'
      JOIN dbo.Tournees t ON t.CamionId = vehicle.Id AND t.C19 = N'Planifiee'
      JOIN dbo.EtapesTournee e ON e.TourneeId = t.Id AND e.C21 = c.C15 AND e.C22 = c.C16
        AND e.C23 = c.C17 AND e.C24 = c.C18
      WHERE ex.C02 = N'FICTIF - Cockpit verification transit v1'
        AND ex.C06 = N'cockpit-transit-verification-v1@example.invalid'
        AND c.C12 LIKE N'FICTIF - Cockpit %' AND c.CamionId IS NULL
        AND NOT EXISTS (SELECT 1 FROM cockpit.Commandes WHERE TourneeId = t.Id)
      ORDER BY e.C25, c.Id`));
    const first = manifest[0]!;
    const target = manifest.at(-1)!;
    const absent = manifest.find((parcel) => parcel.absent)!;
    assert.deepEqual([...new Set(manifest.map((parcel) => parcel.order))], [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(absent.order, 1);
    assert(manifest.every((parcel) => parcel.tourId === first.tourId));
    const run = new SqlRunReader(database);
    assert.deepEqual((await run.list("driver", driver)).map(({ id }) => id), [first.tourId]);
    assert.equal(await run.detail("driver", other, first.tourId), null);
    assert.equal(await run.canStagePhoto(other, first.tourId, target.trackingNumber), false);
    const rejection = (code: string) => (error: unknown) => error instanceof RunCommandProblem && error.code === code;
    const input = (revision: string, fields: Record<string, unknown>) =>
      commandSchema.parse({ key: randomUUID(), revision, ...fields });
    await assert.rejects(runCommand(database, other, "driver", first.tourId, input("0", { kind: "start" })),
      rejection("FORBIDDEN"));
    await assert.rejects(runCommand(database, operator, "operations", first.tourId, input("1", {
      kind: "assign", trackingNumber: first.trackingNumber, deliveryStopId: first.stopId,
    })), rejection("REVISION_CONFLICT"));

    const vault = await PrivateMediaVault.open(media);
    const photo = await sharp({ create: { width: 3, height: 3, channels: 3, background: "#2266aa" } }).png().toBuffer();
    const evidence = await database.verifyWithRollback(async (sqlReader) => {
      const db = { async query(...args: Parameters<typeof sqlReader.query>) {
        try { return await sqlReader.query(...args); }
        catch (error) {
          if (error instanceof Error && "number" in error) {
            console.error(JSON.stringify({ event: "verification_sql_error", number: error.number, message: error.message }));
          }
          throw error;
        }
      } };
      const route = new SqlRunReader(db);
      let revision = "0";
      const checkPhoto = (id: string) => vault.hasPhoto(id);
      async function send(scope: "operations" | "driver", fields: Record<string, unknown>, replay = false) {
        const command = input(revision, fields);
        const actor = scope === "driver" ? driver : operator;
        const result = await runCommand(db, actor, scope, first.tourId, command, checkPhoto);
        if (replay) assert.deepEqual(await runCommand(db, actor, scope, first.tourId, command, checkPhoto), result);
        assert(BigInt(result.revision) > BigInt(revision));
        revision = result.revision;
        return result;
      }
      for (const { trackingNumber, stopId } of manifest) {
        await send("operations", { kind: "assign", trackingNumber, deliveryStopId: stopId }, true);
      }
      for (const { trackingNumber } of manifest) await send("driver", { kind: "load", trackingNumber });
      await send("driver", { kind: "start" });
      const readTarget = () => route.publicTracking(target.trackingNumber, simulation);
      assert.equal((await readTarget())?.remainingStops, 6);
      const transit = new SqlParcelCommands(db, true);
      const current = await transit.current(target.trackingNumber);
      assert(current);
      assert.deepEqual(await transit.moveToTransit({ trackingNumber: target.trackingNumber,
        expectedVersion: current.version, reason: "Vérification de la protection du parcours",
        actor: { ...operator, requestId: randomUUID() } }), { outcome: "managed_by_tour" });
      let lastProofId: number | undefined;
      for (const stopId of new Set(manifest.map((parcel) => parcel.stopId))) {
        await send("driver", { kind: "arrive", stopId });
        for (const parcel of manifest.filter((item) => item.stopId === stopId)) {
          const trackingNumber = parcel.trackingNumber;
          if (parcel.absent) {
            const attempt = await send("driver", { kind: "attempt", trackingNumber, outcome: "Absent" });
            assert(attempt.attemptId);
            assert.equal(attempt.proofId, undefined);
            const tracking = await route.publicTracking(trackingNumber, simulation);
            assert.equal(tracking?.state, "EnLivraison");
            assert.match(tracking.nextAction, /planifier/);
          } else {
            assert.equal(await route.canStagePhoto(driver, first.tourId, trackingNumber), true);
            const deposit = await vault.stage(photo, "image/png", driver, trackingNumber.toLowerCase());
            assert.equal(await route.registerPhoto(driver, first.tourId, trackingNumber, deposit.id, deposit.expiresAt), true);
            const result = await send("driver", { kind: "attempt", trackingNumber, outcome: "Livre",
              recipientName: "Réception fictive", depositId: deposit.id }, true);
            assert(result.attemptId && result.proofId);
            assert((await vault.readReference(deposit.reference)).length > 0);
            lastProofId = result.proofId;
          }
        }
        await send("driver", { kind: "close", stopId });
        if (stopId === manifest.find((item) => item.order === 2)?.stopId) {
          const before = await readTarget();
          assert.equal(before?.remainingStops, 4);
          assert(before.eta);
          await send("driver", { kind: "delay", minutes: 20, reason: "Incident fictif de démonstration" }, true);
          const after = await readTarget();
          assert(after?.eta);
          assert.equal(after.activeDelay, true);
          assert.equal(after.remainingStops, 4);
          const delta = Date.parse(after.eta.earliestAt) - Date.parse(before.eta.earliestAt);
          assert(delta >= 20 * 60_000 && delta < 20 * 60_000 + 5_000, `Unexpected ETA shift ${delta} ms`);
          assert.equal((await route.detail("driver", driver, first.tourId))?.incidents.filter(
            ({ kind }) => kind === "Retard").length, 1);
        }
      }
      const delivered = await readTarget();
      assert.equal(delivered?.state, "Livre");
      assert.equal(delivered.deliveryConfirmed, true);
      assert.equal(delivered.lastMilestone?.state, "Livre");
      assert(!JSON.stringify(delivered).includes("private-media"));
      assert.deepEqual(Object.keys(delivered).sort(), ["checkedAt", "deliveryConfirmed", "eta", "forecastUnavailableReason",
        "lastMilestone", "nextAction", "remainingStops", "state", "trackingNumber"].sort());
      const persisted = await db.query(`SELECT t.C19 AS tourState,
        (SELECT COUNT(*) FROM cockpit.Commandes WHERE TourneeId = t.Id) AS commands,
        (SELECT COUNT(*) FROM cockpit.Outbox WHERE TourneeId = t.Id) AS outbox,
        (SELECT COUNT(*) FROM dbo.Colis c JOIN dbo.HistoriqueColis h ON h.ColisId = c.Id
          WHERE c.C01 = @tracking AND h.C19 = N'Livre') AS deliveryEvents,
        p.C33 AS proofReference, exception.CamionId AS absentTruck
        FROM dbo.Tournees t CROSS JOIN dbo.PreuvesLivraison p CROSS JOIN dbo.Colis exception
        WHERE t.Id = @tour AND p.Id = @proof AND exception.C01 = @absent`, [
        { name: "tour", kind: "int", value: first.tourId }, { name: "proof", kind: "int", value: lastProofId! },
        { name: "tracking", kind: "uuid", value: target.trackingNumber },
        { name: "absent", kind: "uuid", value: absent.trackingNumber },
      ]);
      const row = z.object({ tourState: z.literal("Terminee"), commands: z.number(), outbox: z.number(),
        deliveryEvents: z.literal(1), proofReference: z.string(), absentTruck: z.number().positive() })
        .parse(persisted[0]);
      assert.equal(row.commands, 40);
      assert.equal(row.outbox, row.commands);
      assert((await vault.readReference(row.proofReference)).length > 0);
      await send("driver", { kind: "unload", trackingNumber: absent.trackingNumber }, true);
      const afterUnload = await transit.current(absent.trackingNumber);
      assert.equal(afterUnload?.state, "EnTransit");
      assert.equal(afterUnload.truckId, null);
      assert(afterUnload.warehouseId);
      assert.match((await route.publicTracking(absent.trackingNumber, simulation))!.nextAction, /planifier/);
      return { remainingStops: [6, 4], delayMinutes: 20, status: delivered.state,
        absent: "replanification puis déchargement confirmé", distinctCommands: row.commands + 1 };
    });
    const untouched = await run.detail("operations", operator, first.tourId);
    assert.equal(untouched?.state, "Planifiee");
    assert.equal(untouched.revision, "0");
    assert.equal(untouched.parcels.length, 0);
    console.info(JSON.stringify({ ...evidence, rolledBack: true, demoStillPlayable: true }));
  } finally {
    await rm(media, { recursive: true, force: false }).finally(() => database.close());
  }
}
