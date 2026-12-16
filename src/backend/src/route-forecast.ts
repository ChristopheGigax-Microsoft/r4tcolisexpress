import type { stopTypes } from "@r4t/contracts";

/** One unique visit from the same route snapshot; durations are remaining work, not planned totals. */
interface ForecastVisit {
  id: number;
  type: typeof stopTypes[number];
  closed: boolean;
  travelMs: number | null;
  serviceMs: number | null;
}

/** An unresolved blocking interval applicable to this remaining route, in epoch milliseconds. */
interface BlockedInterval {
  startAt: number;
  endAt: number;
}

/** Visits must be in current route order, with travel measured from the preceding open visit or current position. */
interface ForecastInput {
  active: boolean;
  positionKnown: boolean;
  visits: readonly ForecastVisit[];
  targetId: number;
  referenceAt: number;
  blockedIntervals: readonly BlockedInterval[];
  windowMs: number | null;
}

interface RouteForecast {
  remainingStops: number | null;
  eta: { earliestAt: number; latestAt: number } | null;
}

const isInstant = (value: number) => Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;

function duration(value: number | null): number | null {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
    throw new RangeError("Invalid remaining duration.");
  }
  return value;
}

/** Projects the target's arrival, excluding its own service. Invalid supplied facts throw; missing facts stay unavailable. */
export function projectRouteForecast(input: ForecastInput): RouteForecast {
  const { active, positionKnown, visits, targetId, referenceAt, blockedIntervals } = input;
  if (!active || !positionKnown) return { remainingStops: null, eta: null };
  if (new Set(visits.map((visit) => visit.id)).size !== visits.length) {
    throw new Error("Route forecast requires distinct visits.");
  }
  const targetIndex = visits.findIndex((visit) => visit.id === targetId);
  if (targetIndex < 0 || visits[targetIndex]?.closed) return { remainingStops: null, eta: null };
  const open = visits.slice(0, targetIndex + 1).filter((visit) => !visit.closed);
  const remainingStops = open.slice(0, -1).filter((visit) => visit.type === "Livraison").length;
  const windowMs = duration(input.windowMs);
  if (windowMs === null) return { remainingStops, eta: null };
  if (!isInstant(referenceAt)) throw new RangeError("Invalid forecast reference instant.");

  let arrivalAt = referenceAt;
  for (const visit of open) {
    const travel = duration(visit.travelMs);
    const service = visit.id === targetId ? 0 : duration(visit.serviceMs);
    if (travel === null || service === null) return { remainingStops, eta: null };
    arrivalAt += travel + service;
  }

  let blockedThrough = referenceAt;
  for (const { startAt, endAt } of [...blockedIntervals].sort((a, b) => a.startAt - b.startAt)) {
    if (!isInstant(startAt) || !isInstant(endAt) || startAt >= endAt) {
      throw new RangeError("Invalid route blocking interval.");
    }
    const start = Math.max(startAt, blockedThrough);
    if (start < arrivalAt && start < endAt) {
      // Only extend by the part of this interval not already applied to the projected arrival.
      arrivalAt += endAt - start;
      blockedThrough = endAt;
    }
  }
  const latestAt = arrivalAt + windowMs;
  if (!isInstant(arrivalAt) || !isInstant(latestAt)) throw new RangeError("Forecast instant out of range.");
  return { remainingStops, eta: { earliestAt: arrivalAt, latestAt } };
}
