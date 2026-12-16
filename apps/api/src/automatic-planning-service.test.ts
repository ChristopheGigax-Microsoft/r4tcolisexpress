import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { AutomaticPlanningService } from "./automatic-planning-service.js";
import type { SqlReader, SqlParameter } from "./database.js";

const input = { warehouseId: 1, driverIds: [2], truckIds: [3],
  plannedStart: "2026-12-18T07:00:00.000Z", plannedEnd: "2026-12-18T11:00:00.000Z",
  maxStops: 10, travelMinutes: 10, serviceMinutes: 5 };
const actor = { tenantId: "00000000-0000-4000-8000-000000000001",
  objectId: "00000000-0000-4000-8000-000000000002", roles: ["Operations"] };
const trackingNumber = "00000000-0000-4000-8000-000000000003";
const key = "00000000-0000-4000-8000-000000000004";
const row = {
  warehouse: JSON.stringify({ id: 1, name: "Dépôt", country: "France" }),
  drivers: JSON.stringify([{ id: 2, name: "Conducteur" }]),
  trucks: JSON.stringify([{ id: 3, name: "Fourgon", fictive: false, fixtureVehicle: false, source: "Fiche",
    maxWeightG: 80_000, maxVolumeCm3: 500_000, lengthMm: 1200, widthMm: 800, heightMm: 700,
    doorWidthMm: 750, doorHeightMm: 650 }]),
  parcels: JSON.stringify([{ id: 1, trackingNumber, address: "1 rue ' des Colis", postalCode: "59000",
    city: "Lille", country: "France", lengthCm: 10, widthCm: 10, heightCm: 10, weightKg: 2, fixture: false }]),
};

function fixture() {
  const cached: { fingerprint: string; result: string }[] = [];
  let latestRow: Record<keyof typeof row, string | null> = row;
  const query = vi.fn(async (sql: string, parameters: readonly SqlParameter[] = []): Promise<unknown[]> => {
    if (sql.includes("AS warehouse,")) return [latestRow];
    if (sql.includes("Empreinte AS fingerprint")) return cached;
    if (sql.includes("SELECT @outcome AS outcome")) {
      return [{ outcome: "created", id: parameters.some((p) => p.name === "tourId") ? 20 : 10 }];
    }
    if (sql.includes("CONVERT(varchar(19), @revision)")) return [{ revision: "9007199254740993", result: "{}" }];
    if (sql.includes("VALUES (@tourId,@tenantId")) {
      cached.push({ fingerprint: String(parameters.find((p) => p.name === "fingerprint")?.value),
        result: String(parameters.find((p) => p.name === "result")?.value) });
    }
    return [];
  });
  let committed = 0;
  let rolledBack = 0;
  const transaction = vi.fn();
  async function transact<T>(work: (database: SqlReader) => Promise<T>): Promise<T> {
    transaction();
    try { const result = await work({ query }); committed++; return result; }
    catch (error) { rolledBack++; throw error; }
  }
  const service = new AutomaticPlanningService({ query, transaction: transact });
  return { service, query, transaction, cached, change: (data: typeof latestRow) => { latestRow = data; },
    counts: () => ({ committed, rolledBack }) };
}

describe("automatic proposal persistence", () => {
  it("accepts SQL null for empty JSON arrays and explains the absence of usable resources", async () => {
    const f = fixture();
    f.change({ ...row, trucks: null });
    const proposal = await f.service.preview(input);
    expect(proposal.tours).toHaveLength(0);
    expect(proposal.excluded[0]?.reason).toMatch(/Aucun véhicule/);
    f.change({ ...row, trucks: null, drivers: null, parcels: null });
    expect((await f.service.preview(input)).considered).toBe(0);
    f.change({ ...row, trucks: JSON.stringify([{ id: "invalid" }]) });
    await expect(f.service.preview(input)).rejects.toThrow("Invalid SQL automatic planning data");
  });

  it("reads parameterized SQL only during preview and checks both active and legacy assignments", async () => {
    const { service, query } = fixture();
    const proposal = await service.preview(input);
    expect(proposal.tours).toHaveLength(1);
    const sql = query.mock.calls.map(([text]) => text).join("\n");
    expect(sql).not.toMatch(/\bINSERT\b|\bUPDATE\s+dbo|\bDELETE\b|\bCREATE TABLE\b/);
    expect(sql).toContain("a.FinAt IS NULL");
    expect(sql).toContain("dbo.ColisTournees");
    expect(sql).toContain("reservation.ends IS NULL");
    expect(sql).toContain("c.CamionId IS NULL");
    expect(sql).toContain("selectedTruck.C02 LIKE N'FICTIF - Cockpit %'");
    expect(sql).toContain("selectedOrdinaryTruck.C02 NOT LIKE N'FICTIF - Cockpit %'");
    expect(sql).toContain("c.C12 LIKE N'FICTIF - Cockpit auto colis %'");
    expect(sql).toContain("ex.C02 = N'FICTIF - Cockpit planification automatique v1' THEN 0 ELSE 1 END");
    expect(sql).not.toContain("1 rue ' des Colis");
  });

  it("creates depot tours, stops and existing assignment commands atomically, then replays without writes", async () => {
    const f = fixture();
    const proposal = await f.service.preview(input);
    const command = { input, fingerprint: proposal.fingerprint, key };
    expect(await f.service.commit(actor, command)).toEqual({ tourIds: [10] });
    expect(f.transaction).toHaveBeenCalledTimes(2);
    const insertCalls = f.query.mock.calls.filter(([sql]) => sql.includes("INSERT dbo.Tournees"));
    expect(insertCalls).toHaveLength(1);
    expect(f.query.mock.calls.some(([sql]) => sql.includes("SET EntrepotDepartId"))).toBe(true);
    expect(f.query.mock.calls.some(([sql, params]) => sql.includes("INSERT cockpit.Affectations") &&
      params?.some((p) => p.name === "trackingNumber" && p.value === trackingNumber))).toBe(true);
    const count = f.query.mock.calls.length;
    expect(await f.service.commit(actor, command)).toEqual({ tourIds: [10] });
    expect(f.query.mock.calls.slice(count)).toHaveLength(2);
    expect(f.cached).toHaveLength(1);
    await expect(f.service.commit(actor, { ...command, fingerprint: "a".repeat(64) }))
      .rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("rejects stale proposals before any mutation and rolls back an assignment failure", async () => {
    const f = fixture();
    const proposal = await f.service.preview(input);
    f.change({ ...row, parcels: "[]" });
    await expect(f.service.commit(actor, { input, fingerprint: proposal.fingerprint, key }))
      .rejects.toMatchObject({ code: "PROPOSAL_STALE" });
    expect(f.query.mock.calls.some(([sql]) => sql.includes("INSERT dbo.Tournees"))).toBe(false);
    f.change(row);
    f.query.mockImplementation(async (sql) => {
      if (sql.includes("AS warehouse,")) return [row];
      if (sql.includes("SELECT @outcome AS outcome")) return [{ outcome: "created", id: 10 }];
      if (sql.includes("INSERT cockpit.Affectations")) throw { number: 52111 };
      return [];
    });
    await expect(f.service.commit(actor, { input, fingerprint: proposal.fingerprint, key }))
      .rejects.toMatchObject({ code: "CAPACITY_EXCEEDED" });
    expect(f.counts().rolledBack).toBe(2);
    expect(f.cached).toHaveLength(0);
  });

  it("refuses a replay belonging to another command kind", async () => {
    const f = fixture();
    const fingerprint = "b".repeat(64);
    f.cached.push({ fingerprint: createHash("sha256").update(JSON.stringify({ kind: "automatic-plan", input, fingerprint }))
      .digest("hex"), result: "{}" });
    await expect(f.service.commit(actor, { input, fingerprint, key })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });
});
