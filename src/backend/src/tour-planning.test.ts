import { describe, expect, it, vi } from "vitest";
import { SqlTourPlanning } from "./tour-planning.js";

describe("existing-schema planning boundary", () => {
  it("binds reservations and preserves half-open, unknown-end and cancelled-tour checks", async () => {
    const query = vi.fn().mockResolvedValue([{ outcome: "existing", id: 8 }]);
    const result = await new SqlTourPlanning({ query }).ensureTour({
      driverId: 2, truckId: 3, plannedStart: "2026-12-18T07:00:00.000Z",
      plannedEnd: "2026-12-18T08:00:00.000Z",
    });
    expect(result).toEqual({ outcome: "existing", id: 8 });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("sys.sp_getapplock"), [
      { name: "driverId", kind: "int", value: 2 }, { name: "truckId", kind: "int", value: 3 },
      { name: "plannedStart", kind: "text", value: "2026-12-18T07:00:00.000Z" },
      { name: "plannedEnd", kind: "text", value: "2026-12-18T08:00:00.000Z" },
    ]);
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("reservation.starts < @finish");
    expect(sql).toContain("reservation.ends IS NULL OR reservation.ends > @start");
    expect(sql).toContain("t.C19 = N'Annulee' AND t.C38 IS NULL");
    expect(sql).toContain("IF XACT_STATE() <> 0 ROLLBACK TRANSACTION");
    expect(sql).not.toMatch(/UPDATE|DELETE|CREATE TABLE/);
  });

  it("binds literal stop content and never overwrites an occupied slot", async () => {
    const query = vi.fn().mockResolvedValue([{ outcome: "stop_occupied", id: 9 }]);
    const input = { type: "Livraison" as const, address: "Adresse fictive ' ;",
      postalCode: "00000", city: "Ville fictive", country: "France" };
    expect(await new SqlTourPlanning({ query }).ensureStop(8, 2, input))
      .toEqual({ outcome: "stop_occupied" });
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).not.toContain(input.address);
    expect(sql).toContain("CONVERT(varbinary(max), C21)");
    expect(sql).toContain("dbo.TentativesLivraison");
    expect(sql).not.toMatch(/UPDATE|DELETE/);
    expect(query).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining([
      { name: "tourId", kind: "int", value: 8 }, { name: "order", kind: "int", value: 2 },
      { name: "address", kind: "text", value: input.address },
    ]));
  });
});
