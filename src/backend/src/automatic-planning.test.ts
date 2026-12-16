import { describe, expect, it } from "vitest";
import { automaticPlanningInput, generateAutomaticProposal, type PlanningSnapshot } from "./automatic-planning.js";

const input = automaticPlanningInput.parse({
  warehouseId: 1, driverIds: [1, 2], truckIds: [1, 2],
  plannedStart: "2026-12-18T07:00:00Z", plannedEnd: "2026-12-18T11:00:00Z",
  maxStops: 10, travelMinutes: 10, serviceMinutes: 5,
});
const truck = { id: 1, name: "Véhicule", fictive: false, fixtureVehicle: false, source: "Constructeur",
  maxWeightG: 10_000, maxVolumeCm3: 100_000, lengthMm: 1000, widthMm: 1000, heightMm: 1000,
  doorWidthMm: 900, doorHeightMm: 900 };
const parcel = (id: number, overrides: Partial<PlanningSnapshot["parcels"][number]> = {}) => ({
  id, trackingNumber: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
  address: `${id} rue des Colis`, postalCode: "59000", city: "Lille", country: "France",
  lengthCm: 10, widthCm: 10, heightCm: 10, weightKg: 4, fixture: false, ...overrides,
});
const snapshot = (parcels: PlanningSnapshot["parcels"]): PlanningSnapshot => ({
  warehouse: { id: 1, name: "Dépôt", country: "France" },
  drivers: [{ id: 1, name: "Chauffeur A" }, { id: 2, name: "Chauffeur B" }],
  trucks: [truck, { ...truck, id: 2 }], parcels,
});

describe("automatic postal proposals", () => {
  it("groups shared addresses, assigns every parcel at most once and respects aggregate capacity", () => {
    const data = snapshot([parcel(1), parcel(2, { address: " 1 rue des COLIS " }), parcel(3), parcel(4)]);
    const result = generateAutomaticProposal(input, data);
    expect(result.tours).toHaveLength(2);
    expect(result.tours[0]?.stops).toHaveLength(1);
    expect(result.tours[0]?.stops[0]?.trackingNumbers).toHaveLength(2);
    expect(result.tours.every((tour) => tour.weightKg <= 10 && tour.volumeLitres <= 100)).toBe(true);
    const assigned = result.tours.flatMap((tour) => tour.stops.flatMap((stop) => stop.trackingNumbers));
    expect(assigned).toHaveLength(4);
    expect(new Set(assigned).size).toBe(4);
    expect(result.excluded).toHaveLength(0);
    expect(generateAutomaticProposal(input, { ...data, parcels: [...data.parcels].reverse(),
      drivers: [...data.drivers].reverse(), trucks: [...data.trucks].reverse() })).toEqual(result);
  });

  it("accounts for the return leg and leaves excess stops explicitly unassigned", () => {
    const result = generateAutomaticProposal({ ...input, driverIds: [1], truckIds: [1],
      plannedEnd: "2026-12-18T07:25:00Z" }, {
      ...snapshot([parcel(1), parcel(2)]), drivers: [{ id: 1, name: "A" }], trucks: [truck],
    });
    expect(result.tours).toHaveLength(1);
    expect(result.tours[0]?.estimatedMinutes).toBe(25);
    expect(result.excluded).toHaveLength(1);
    expect(generateAutomaticProposal({ ...input, plannedEnd: "2026-12-18T07:24:00Z" },
      snapshot([parcel(1)])).tours).toHaveLength(0);
  });

  it("rejects incomplete addresses, international deliveries, invalid demands and oversized parcels", () => {
    const result = generateAutomaticProposal(input, snapshot([
      parcel(1, { address: "" }), parcel(2, { country: "Belgique" }),
      parcel(3, { weightKg: 0 }), parcel(4, { widthCm: 95 }), parcel(5, { lengthCm: 101 }),
    ]));
    expect(result.tours).toEqual([]);
    expect(result.excluded.map((item) => item.reason)).toEqual([
      expect.stringMatching(/incomplète/), expect.stringMatching(/internationale/),
      expect.stringMatching(/invalides/), expect.stringMatching(/incompatible/), expect.stringMatching(/incompatible/),
    ]);
  });

  it("enforces volume, stop limits, and fixture-only vehicle profiles without silently approving them", () => {
    const data = snapshot([parcel(1, { lengthCm: 50, widthCm: 50, heightCm: 50 }), parcel(2)]);
    expect(generateAutomaticProposal(input, data).excluded).toHaveLength(1);
    const onlyFixture = { ...data, parcels: [parcel(2)], trucks: [{ ...truck, fictive: true, fixtureVehicle: true }] };
    expect(generateAutomaticProposal(input, onlyFixture).tours).toHaveLength(0);
    onlyFixture.parcels = [parcel(2, { fixture: true })];
    const result = generateAutomaticProposal(input, onlyFixture);
    expect(result.tours[0]?.capacityVerified).toBe(false);
    expect(result.warnings.join(" ")).toMatch(/pas vérifiés/);
    expect(result.warnings.join(" ")).toMatch(/véhicule de test fictif/);
    const limited = generateAutomaticProposal({ ...input, maxStops: 1 }, snapshot([parcel(1), parcel(2), parcel(3)]));
    expect(limited.tours.every((tour) => tour.stops.length <= 1)).toBe(true);
    expect(limited.excluded).toHaveLength(1);
  });

  it("refuses duplicate resources, oversized requests and invalid time windows", () => {
    for (const invalid of [
      { ...input, driverIds: [1, 1] }, { ...input, truckIds: [] },
      { ...input, maxStops: 101 }, { ...input, serviceMinutes: 0 },
      { ...input, plannedEnd: input.plannedStart }, { ...input, plannedEnd: "2026-12-19T07:00:00Z" },
    ]) expect(automaticPlanningInput.safeParse(invalid).success).toBe(false);
  });
});
