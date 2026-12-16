import { describe, expect, it, vi } from "vitest";
import { escapeSearchText, SqlCockpitReader } from "./repository.js";

const uuid = "00000000-0000-4000-8000-000000000001";

describe("SQL mapping and discovery", () => {
  it("maps driver activity and tour state separately from parcel states", async () => {
    const query = vi.fn().mockResolvedValueOnce([{
      kind: "drivers", total: 1, id: 2, lastName: "Fictif", firstName: "Test", active: false,
    }]).mockResolvedValueOnce([{
      kind: "tours", total: 1, id: 3, driverId: 2, truckId: 4, state: "Planifiee",
      plannedStart: new Date("2026-12-15T10:00:00Z"), plannedEnd: null, actualStart: null, actualEnd: null,
      assignedParcels: 3, unplannedParcels: 1,
    }]);
    const reader = new SqlCockpitReader({ query });
    const driver = (await reader.catalog("drivers", { page: 1, pageSize: 25 })).items[0];
    expect(driver).toMatchObject({ active: false });
    expect(query.mock.calls[0]?.[0]).toContain("C07 AS active");
    const tour = (await reader.catalog("tours", { page: 1, pageSize: 25 })).items[0];
    expect(tour).toMatchObject({ state: "Planifiee", plannedStart: "2026-12-15T10:00:00.000Z" });
    expect(tour).toMatchObject({ assignedParcels: 3, unplannedParcels: 1 });
    expect(query.mock.calls[1]?.[0]).toContain("C38 AS actualStart");
    expect(query.mock.calls[1]?.[0]).toContain("ct.EtapeCollecteId IS NULL AND ct.EtapeLivraisonId IS NULL");
  });

  it("distinguishes a missing tour from an existing empty tour and retains multiple parcels at one stop", async () => {
    const stop = { id: 4, order: 2, type: "Livraison", address: "Adresse fictive",
      postalCode: "69000", city: "Lyon", country: "France", plannedArrival: null,
      collectionParcels: 0, deliveryParcels: 3 };
    const query = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: null }])
      .mockResolvedValueOnce([stop]);
    const reader = new SqlCockpitReader({ query });
    expect(await reader.tourStops(99)).toBeNull();
    expect(await reader.tourStops(3)).toEqual([]);
    expect(await reader.tourStops(3)).toEqual([stop]);
    expect(query.mock.calls[2]?.[0]).toContain("ORDER BY e.C25");
    expect(query.mock.calls[2]?.[1]).toEqual([{ name: "tourId", kind: "int", value: 3 }]);
  });

  it("finds a lost unlocated parcel by exact UUID regardless of list state", async () => {
    const query = vi.fn().mockResolvedValue([{
      total: 1, id: 7, trackingNumber: uuid, state: "Perdu",
      senderId: 3, warehouseId: null, truckId: null,
    }]);
    const result = await new SqlCockpitReader({ query }).parcels({
      trackingNumber: uuid, state: "Livre", page: 1, pageSize: 25,
    });
    expect(result.items[0]?.state).toBe("Perdu");
    const [text, parameters] = query.mock.calls[0]!;
    expect(text).toContain("c.C01 = @trackingNumber");
    expect(text).not.toContain("c.C19 = @state");
    expect(text).not.toContain("JOIN");
    expect(parameters).toContainEqual({ name: "trackingNumber", kind: "uuid", value: uuid });
  });

  it("preserves totals for an empty page and does not manufacture an entity", async () => {
    const reader = new SqlCockpitReader({
      query: vi.fn().mockResolvedValue([{ total: 30, id: null }]),
    });
    expect(await reader.senders({ page: 3, pageSize: 25 }))
      .toEqual({ total: 30, items: [], page: 3, pageSize: 25 });
  });

  it("scopes sender parcels without dropping unlocated or lost shipments", async () => {
    const query = vi.fn().mockResolvedValue([{
      total: 1, id: 7, trackingNumber: uuid, state: "Perdu",
      senderId: 12, warehouseId: null, truckId: null,
    }]);
    const result = await new SqlCockpitReader({ query }).parcels({ senderId: 12, page: 1, pageSize: 25 });
    expect(result.items[0]?.warehouseId).toBeNull();
    const [text, parameters] = query.mock.calls[0]!;
    expect(text).toContain("c.ExpediteurId = @senderId");
    expect(parameters).toContainEqual({ name: "senderId", kind: "int", value: 12 });
    expect(text).not.toContain("JOIN");
  });

  it("finds homonyms without requiring parcels and treats SQL wildcard input literally", async () => {
    const query = vi.fn().mockResolvedValue([
      { total: 2, id: 1, name: "École O'Brien", city: "Lyon", country: "France" },
      { total: 2, id: 2, name: "École O'Brien", city: "Paris", country: "France" },
    ]);
    const result = await new SqlCockpitReader({ query }).senders({
      name: "  École O'Brien %_[~  ", page: 1, pageSize: 25,
    });
    expect(result.items.map((row) => row.id)).toEqual([1, 2]);
    const [text, parameters] = query.mock.calls[0]!;
    expect(text).not.toContain("O'Brien");
    expect(text).not.toContain("JOIN");
    expect(text).toContain("COLLATE Latin1_General_100_CI_AI_SC");
    expect(parameters).toContainEqual({
      name: "name", kind: "text", value: "%École O'Brien ~%~_~[~~%",
    });
    expect(escapeSearchText("a%_['~")).toBe("a~%~_~['~~");
  });

  it("projects only public allowlisted data and never exposes the history comment", async () => {
    const query = vi.fn().mockResolvedValue([{
      trackingNumber: uuid, state: "Livre", milestoneState: "Livre",
      recordedAt: new Date("2026-12-01T10:00:00Z"),
      checkedAt: new Date("2026-12-15T10:00:00Z"),
      recipient: "PRIVATE", comment: "PRIVATE", photo: "PRIVATE", truckId: 22,
    }]);
    const result = await new SqlCockpitReader({ query }).publicTracking(uuid);
    expect(result?.lastMilestone?.recordedAt).toBe("2026-12-01T10:00:00.000Z");
    expect(result?.eta).toBeNull();
    expect(result?.remainingStops).toBeNull();
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    expect(Object.keys(result!).sort()).toEqual([
      "checkedAt", "eta", "forecastUnavailableReason", "lastMilestone",
      "nextAction", "remainingStops", "state", "trackingNumber",
    ]);
  });

  it("does not round BIGINT history identifiers", async () => {
    const query = vi.fn().mockResolvedValue([{
      id: "9223372036854775806", state: "Perdu", recordedAt: new Date("2026-12-15T10:00:00Z"),
    }]);
    const result = await new SqlCockpitReader({ query }).history(uuid);
    expect(result?.[0]?.id).toBe("9223372036854775806");
    expect(query.mock.calls[0]?.[0]).toContain("CONVERT(varchar(20), h.Id)");
  });

  it("distinguishes no match, invalid database state and a database failure", async () => {
    const query = vi.fn().mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ trackingNumber: uuid, state: "Depose" }])
      .mockRejectedValueOnce(new Error("SQL unavailable"));
    const reader = new SqlCockpitReader({ query });
    expect(await reader.publicTracking(uuid)).toBeNull();
    await expect(reader.publicTracking(uuid)).rejects.toThrow();
    await expect(reader.publicTracking(uuid)).rejects.toThrow("SQL unavailable");
  });
});
