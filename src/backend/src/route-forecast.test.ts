import { describe, expect, it } from "vitest";
import { projectRouteForecast } from "./route-forecast.js";

const minute = 60_000;
const referenceAt = Date.parse("2026-12-15T12:00:00Z");
const scenario = {
  active: true,
  positionKnown: true,
  referenceAt,
  targetId: 7,
  visits: Array.from({ length: 7 }, (_, index) => ({
    id: index + 1, type: "Livraison" as const, closed: false, travelMs: 2 * minute, serviceMs: minute,
  })),
  blockedIntervals: [],
  windowMs: 5 * minute,
};

describe("simulated route forecast", () => {
  it("counts six then four open delivery visits before the target, excluding a collection", () => {
    expect(projectRouteForecast(scenario)).toEqual({
      remainingStops: 6,
      eta: { earliestAt: referenceAt + 20 * minute, latestAt: referenceAt + 25 * minute },
    });
    const forecast = projectRouteForecast({
      ...scenario,
      visits: [
        ...scenario.visits.slice(0, 2).map((visit) => ({ ...visit, closed: true })),
        { id: 8, type: "Collecte", closed: false, travelMs: minute, serviceMs: 2 * minute },
        ...scenario.visits.slice(2),
      ],
    });
    expect(forecast).toEqual({
      remainingStops: 4,
      eta: { earliestAt: referenceAt + 17 * minute, latestAt: referenceAt + 22 * minute },
    });
  });

  it("applies a 20-minute delay only once, including overlap and elapsed time", () => {
    const input = {
      ...scenario,
      blockedIntervals: [
        { startAt: referenceAt + 5 * minute, endAt: referenceAt + 15 * minute },
        { startAt: referenceAt, endAt: referenceAt + 20 * minute },
        { startAt: referenceAt + 45 * minute, endAt: referenceAt + 60 * minute },
      ],
    };
    const first = projectRouteForecast(input);
    expect(first.eta?.earliestAt).toBe(referenceAt + 40 * minute);
    expect(projectRouteForecast(input)).toEqual(first);
    expect(projectRouteForecast({ ...input, referenceAt: referenceAt + 10 * minute })).toEqual(first);
    expect(projectRouteForecast({
      ...input, referenceAt: referenceAt + 10 * minute, blockedIntervals: [],
    }).eta?.earliestAt).toBe(referenceAt + 30 * minute);
  });

  it("recalculates after reordering and keeps missing position and durations distinct", () => {
    const [first, second, target] = [scenario.visits[0]!, scenario.visits[1]!, scenario.visits[6]!];
    expect(projectRouteForecast({ ...scenario, visits: [second, target, first] }).remainingStops).toBe(1);
    expect(projectRouteForecast({ ...scenario, positionKnown: false })).toEqual({ remainingStops: null, eta: null });
    expect(projectRouteForecast({ ...scenario, visits: [first, { ...target, travelMs: null }] }))
      .toEqual({ remainingStops: 1, eta: null });
    expect(projectRouteForecast({ ...scenario, visits: [first, { ...target, closed: true }] }))
      .toEqual({ remainingStops: null, eta: null });
  });

  it("rejects duplicated visits instead of overcounting a multi-parcel stop", () => {
    expect(() => projectRouteForecast({ ...scenario, visits: [...scenario.visits, scenario.visits[0]!] }))
      .toThrow("distinct visits");
  });
});
