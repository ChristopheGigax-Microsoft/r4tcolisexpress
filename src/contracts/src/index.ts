export const parcelStates = [
  "Enregistre", "EnTransit", "EnLivraison", "Livre", "Retourne", "Annule", "Perdu",
] as const;
export type ParcelState = typeof parcelStates[number];

export const parcelStateLabels: Record<ParcelState, string> = {
  Enregistre: "Enregistré",
  EnTransit: "En transit",
  EnLivraison: "En cours de livraison",
  Livre: "Livré déclaré",
  Retourne: "Retourné",
  Annule: "Annulé",
  Perdu: "Déclaré perdu",
};

/** Public allowlist: no address, person, resource location or internal comment. */
export interface PublicTracking {
  trackingNumber: string;
  state: ParcelState;
  lastMilestone: { state: ParcelState; recordedAt: string } | null;
  checkedAt: string;
  eta: { earliestAt: string; latestAt: string } | null;
  remainingStops: number | null;
  activeDelay?: boolean;
  deliveryConfirmed?: boolean;
  forecastUnavailableReason: string;
  nextAction: string;
}

export interface ParcelSummary {
  id: number;
  trackingNumber: string;
  state: ParcelState;
  senderId: number;
  warehouseId: number | null;
  truckId: number | null;
}

/** Opaque SQL content fingerprint for conditional changes, not a rowversion. */
export interface VersionedParcel extends ParcelSummary {
  version: string;
}

export const catalogKinds = ["warehouses", "trucks", "drivers", "tours"] as const;
export type CatalogKind = typeof catalogKinds[number];

/** A finite half-open reservation [start, end); ISO instants must include an explicit timezone. */
export interface PlannedTourInput {
  driverId: number;
  truckId: number;
  plannedStart: string;
  plannedEnd: string;
}

/** One-depot postal proposals; durations are theoretical, not road travel estimates. */
export interface AutomaticPlanningInput {
  warehouseId: number;
  driverIds: number[];
  truckIds: number[];
  plannedStart: string;
  plannedEnd: string;
  maxStops: number;
  travelMinutes: number;
  serviceMinutes: number;
}

export interface ProposedStop {
  address: string;
  postalCode: string;
  city: string;
  country: string;
  trackingNumbers: string[];
}

export interface ProposedTour {
  driverId: number;
  driverName: string;
  truckId: number;
  truckName: string;
  stops: ProposedStop[];
  weightKg: number;
  volumeLitres: number;
  estimatedMinutes: number;
  capacityVerified: boolean;
}

/** Fingerprint covers inputs and persisted facts; confirmation must re-read and compare. */
export interface AutomaticPlanningProposal {
  fingerprint: string;
  tours: ProposedTour[];
  excluded: { trackingNumber: string; reason: string }[];
  warnings: string[];
  considered: number;
  truncated: boolean;
}

export const stopTypes = ["Collecte", "Livraison", "Entrepot"] as const;

/** Initial planned stop only; neither an actual visit nor a parcel assignment. */
export interface PlannedStopInput {
  type: typeof stopTypes[number];
  address: string;
  postalCode: string;
  city: string;
  country: string;
}

/** Internal catalog projections, not driver permissions or proof of load feasibility. */
export type CatalogItem =
  | { kind: "warehouses"; id: number; name: string; city: string; country: string }
  | { kind: "trucks"; id: number; name: string | null; registration: string; warehouseId: number | null }
  | { kind: "drivers"; id: number; lastName: string; firstName: string; active: boolean }
  | { kind: "tours"; id: number; driverId: number; truckId: number; state: string;
      plannedStart: string; plannedEnd: string | null; actualStart: string | null; actualEnd: string | null;
      assignedParcels: number; unplannedParcels: number };

/** Planned order and assignment counts only; no inferred real progress or remaining stops. */
export interface TourStop {
  id: number;
  order: number;
  type: string;
  address: string;
  postalCode: string;
  city: string;
  country: string;
  plannedArrival: string | null;
  collectionParcels: number;
  deliveryParcels: number;
}

export interface SenderSummary {
  id: number;
  name: string;
  city: string;
  country: string;
}

/** Internal operations only; never include these fields in public tracking. */
export interface SenderDetail extends SenderSummary {
  phone: string | null;
  email: string | null;
  address: string;
  postalCode: string;
}

/** History identifiers are decimal strings, including above Number.MAX_SAFE_INTEGER. */
export interface ParcelHistoryEntry {
  id: string;
  state: ParcelState;
  recordedAt: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiProblem {
  error: { code: string; message: string; requestId: string };
}

/** Only non-secret browser configuration; null keeps protected features closed. */
export interface BrowserConfiguration {
  auth: null | {
    tenantId: string;
    clientId: string;
    scope: string;
  };
}
