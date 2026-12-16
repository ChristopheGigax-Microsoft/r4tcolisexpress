import { describe, expect, it, vi } from "vitest";
import { parseReferenceInput, SqlReferenceManagement } from "./reference-management.js";

const version = "A".repeat(64);
const sender = { name: "Entreprise fictive", phone: null, email: null, address: "Rue fictive",
  postalCode: "00000", city: "Ville fictive", country: "France" };

describe("existing reference SQL CAS", () => {
  it("uses the mapped sender columns, SQL row SHA256 and bound identifiers on reads", async () => {
    const query = vi.fn().mockResolvedValue([{ id: 7, ...sender, version }]);
    expect(await new SqlReferenceManagement({ query }).current("senders", 7))
      .toEqual({ kind: "senders", id: 7, ...sender, version });
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("dbo.Expediteurs");
    expect(sql).toContain("r.C05 AS [phone]");
    expect(sql).toContain("r.C21 AS [address]");
    expect(sql).toContain("HASHBYTES('SHA2_256'");
    expect(sql).toContain("SELECT r.* FOR JSON PATH, INCLUDE_NULL_VALUES");
    expect(query).toHaveBeenCalledWith(expect.any(String), [{ name: "id", kind: "int", value: 7 }]);
  });

  it("binds nullable text safely and compares stale versions before null-safe exact content", async () => {
    const query = vi.fn().mockResolvedValue([{ outcome: "unchanged", id: 7, ...sender, version }]);
    const result = await new SqlReferenceManagement({ query }).update(7, version,
      { kind: "senders", ...sender, name: "Fictif '; UPDATE dbo.Colis --" });
    expect(result.outcome).toBe("unchanged");
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).not.toContain("Fictif");
    expect(sql).toContain("UPDLOCK, HOLDLOCK");
    expect(sql).toContain("EXCEPT SELECT");
    expect(sql).toContain("CONVERT(varbinary(max), CONVERT(nvarchar(200), @name))");
    expect(sql.indexOf("@actualVersion <> @expectedVersion")).toBeLessThan(sql.indexOf("EXCEPT SELECT"));
    expect(sql.indexOf("SET @outcome = 'unchanged'")).toBeLessThan(sql.indexOf("UPDATE dbo.Expediteurs"));
    expect(sql).toContain("IF XACT_STATE() <> 0 ROLLBACK TRANSACTION");
    expect(sql).not.toMatch(/INSERT|DELETE|CREATE TABLE|ALTER TABLE/);
    expect(query).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining([
      { name: "id", kind: "int", value: 7 },
      { name: "expectedVersion", kind: "text", value: version },
      { name: "phone", kind: "int", value: null },
      { name: "name", kind: "text", value: "Fictif '; UPDATE dbo.Colis --" },
    ]));
  });

  it("coordinates truck warehouse checks and tour resource locks with planning", async () => {
    const query = vi.fn().mockResolvedValue([{ outcome: "resource_busy" }]);
    expect(await new SqlReferenceManagement({ query }).update(4, version,
      { kind: "trucks", registration: "FAKE-001", name: null, warehouseId: 5 }))
      .toEqual({ outcome: "resource_busy" });
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("R4T.Cockpit.TourPlanning.v1");
    expect(sql.indexOf("sp_getapplock")).toBeLessThan(sql.indexOf("FROM dbo.Camions r WITH (UPDLOCK"));
    expect(sql).toContain("dbo.Entrepots WITH (UPDLOCK, HOLDLOCK) WHERE Id = @warehouseId");
    expect(sql).toContain("INTERSECT SELECT @warehouseId");
    expect(sql).toContain("CamionId = @id AND C19 IN (N'Planifiee', N'EnCours')");
    expect(sql).toContain("EntrepotRattachementId = CONVERT(int, @warehouseId)");
    expect(query).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining([
      { name: "warehouseId", kind: "int", value: 5 },
    ]));
  });

  it("binds driver BIT as an int and blocks deactivation only while a live tour references it", async () => {
    const query = vi.fn().mockResolvedValue([{ outcome: "resource_busy" }]);
    await new SqlReferenceManagement({ query }).update(4, version,
      { kind: "drivers", lastName: "Fictif", firstName: "Test", phone: "000", email: null, active: false });
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("@active = 0");
    expect(sql).toContain("C07 = 1");
    expect(sql).toContain("ChauffeurId = @id AND C19 IN (N'Planifiee', N'EnCours')");
    expect(sql).toContain("C07 = CONVERT(bit, @active)");
    expect(query).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining([
      { name: "active", kind: "int", value: 0 },
    ]));
  });

  it.each(["not_found", "conflict", "warehouse_missing"] as const)("returns %s without inventing success", async (outcome) => {
    const query = vi.fn().mockResolvedValue([{ outcome }]);
    expect(await new SqlReferenceManagement({ query }).update(7, version, { kind: "senders", ...sender }))
      .toEqual({ outcome });
  });

  it("maps warehouses without sender contacts and handles absent resources", async () => {
    const query = vi.fn().mockResolvedValue([]);
    expect(await new SqlReferenceManagement({ query }).current("warehouses", 2)).toBeNull();
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("dbo.Entrepots");
    expect(sql).not.toContain("C05");
  });

  it("preserves exact existing text on read and parses confirmed driver updates", async () => {
    const driver = { lastName: " Fictif ", firstName: "Test", phone: "000", email: null, active: true };
    const query = vi.fn().mockResolvedValueOnce([{ id: 8, version, ...driver }])
      .mockResolvedValueOnce([{ outcome: "updated", id: 8, version: "B".repeat(64), ...driver }]);
    const service = new SqlReferenceManagement({ query });
    expect((await service.current("drivers", 8))).toEqual({ kind: "drivers", id: 8, version, ...driver });
    expect(await service.update(8, version, { kind: "drivers", ...driver }))
      .toEqual({ outcome: "updated", resource: { kind: "drivers", id: 8, version: "B".repeat(64), ...driver } });
  });

  it("rejects malformed or oversized replacement bodies before SQL", async () => {
    expect(() => parseReferenceInput("senders", { ...sender, name: "x".repeat(201) })).toThrow();
    expect(() => parseReferenceInput("senders", { ...sender, id: 2 })).toThrow();
    expect(() => parseReferenceInput("trucks", { registration: "x", name: null, warehouseId: 0 })).toThrow();
    expect(() => parseReferenceInput("drivers",
      { lastName: "x", firstName: "x", phone: "", email: null, active: true })).toThrow();
    const query = vi.fn();
    await expect(new SqlReferenceManagement({ query }).current("senders", 0)).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });

  it("propagates SQL failures without converting them into business outcomes", async () => {
    const failure = new Error("unavailable");
    const query = vi.fn().mockRejectedValue(failure);
    await expect(new SqlReferenceManagement({ query }).update(7, version, { kind: "senders", ...sender }))
      .rejects.toBe(failure);
  });
});
