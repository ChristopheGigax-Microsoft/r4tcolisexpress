import { z } from "zod";
import type { AutomaticPlanningInput, AutomaticPlanningProposal, ProposedStop, ProposedTour } from "@r4t/contracts";

const id = z.number().int().positive().max(2_147_483_647);
const ids = z.array(id).min(1).max(8).refine((values) => new Set(values).size === values.length);
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
export const automaticPlanningInput = z.object({
  warehouseId: id, driverIds: ids, truckIds: ids, plannedStart: instant, plannedEnd: instant,
  maxStops: z.number().int().min(1).max(100),
  travelMinutes: z.number().int().min(1).max(120),
  serviceMinutes: z.number().int().min(1).max(60),
}).strict().refine((value) => {
  const duration = Date.parse(value.plannedEnd) - Date.parse(value.plannedStart);
  return duration > 0 && duration <= 12 * 60 * 60_000 &&
    Date.parse(value.plannedStart) >= Date.parse("2000-01-01T00:00:00Z") &&
    Date.parse(value.plannedEnd) < Date.parse("2100-01-01T00:00:00Z");
}, { message: "Le créneau doit durer entre une minute et douze heures." });

export const planningSnapshotSchema = z.object({
  warehouse: z.object({ id, name: z.string(), country: z.string() }).nullable(),
  drivers: z.array(z.object({ id, name: z.string() })),
  trucks: z.array(z.object({
    id, name: z.string(), fictive: z.boolean(), fixtureVehicle: z.boolean(), source: z.string(),
    maxWeightG: z.number().positive(), maxVolumeCm3: z.number().positive(),
    lengthMm: z.number().positive(), widthMm: z.number().positive(), heightMm: z.number().positive(),
    doorWidthMm: z.number().positive(), doorHeightMm: z.number().positive(),
  })),
  parcels: z.array(z.object({
    id, trackingNumber: z.uuid(), address: z.string(), postalCode: z.string(), city: z.string(), country: z.string(),
    lengthCm: z.number(), widthCm: z.number(), heightCm: z.number(), weightKg: z.number(), fixture: z.boolean(),
  })),
});
export type PlanningSnapshot = z.infer<typeof planningSnapshotSchema>;
type Truck = PlanningSnapshot["trucks"][number];
type Parcel = PlanningSnapshot["parcels"][number];
const normalized = (value: string) => value.trim().toLocaleUpperCase("fr-FR");
const addressKey = (parcel: ProposedStop | Parcel) =>
  [parcel.country, parcel.postalCode, parcel.city, parcel.address].map(normalized).join("\u0000");
const compare = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const grams = (parcels: Parcel[]) => parcels.reduce((sum, parcel) => sum + Math.ceil(parcel.weightKg * 1000), 0);
const volume = (parcels: Parcel[]) => parcels.reduce((sum, parcel) =>
  sum + Math.ceil(parcel.lengthCm * parcel.widthCm * parcel.heightCm), 0);

function fits(truck: Truck, parcels: Parcel[]): boolean {
  return (!truck.fictive || truck.fixtureVehicle && parcels.every((parcel) => parcel.fixture)) &&
    parcels.every((parcel) => parcel.lengthCm * 10 <= truck.lengthMm &&
      parcel.widthCm * 10 <= truck.widthMm && parcel.heightCm * 10 <= truck.heightMm &&
      parcel.widthCm * 10 <= truck.doorWidthMm && parcel.heightCm * 10 <= truck.doorHeightMm);
}

/**
 * Deterministic postal grouping and capacity-constrained best-fit allocation, never road optimization.
 * Same-address groups stay together. Theoretical duration includes one return leg; no physical packing is claimed.
 */
export function generateAutomaticProposal(input: AutomaticPlanningInput, snapshot: PlanningSnapshot):
  Omit<AutomaticPlanningProposal, "fingerprint" | "truncated"> {
  const excluded: AutomaticPlanningProposal["excluded"] = [];
  const warnings = [
    "Ordre par pays, code postal et adresse, sans calcul routier ni trafic. Vérifiez le parcours avant validation.",
    "Durées théoriques incluant un trajet de retour au dépôt. Aucune heure d’arrivée contractuelle n’est calculée.",
    "Les sommes de poids et volume et le gabarit sont contrôlés, pas l’agencement physique du chargement.",
  ];
  if (snapshot.drivers.length < input.driverIds.length) warnings.push("Certains chauffeurs sont inactifs ou indisponibles.");
  if (snapshot.trucks.length < input.truckIds.length) {
    warnings.push("Certains véhicules sont indisponibles, hors dépôt ou sans profil de capacité complet.");
  }
  if (snapshot.trucks.some((truck) => truck.fixtureVehicle)) {
    warnings.push("Un véhicule de test fictif est sélectionné : seuls les colis fictifs compatibles peuvent lui être affectés.");
  }
  const windowMinutes = (Date.parse(input.plannedEnd) - Date.parse(input.plannedStart)) / 60_000;
  const maxStops = Math.min(input.maxStops, Math.floor(
    (windowMinutes - input.travelMinutes) / (input.travelMinutes + input.serviceMinutes)));
  const groups = new Map<string, Parcel[]>();
  for (const parcel of [...snapshot.parcels].sort((a, b) => a.id - b.id)) {
    const reason = ![parcel.address, parcel.postalCode, parcel.city, parcel.country].every((value) => value.trim())
      ? "Adresse de livraison incomplète."
      : normalized(parcel.country) !== normalized(snapshot.warehouse?.country ?? "")
        ? "Livraison internationale hors périmètre de cet assistant."
        : [parcel.lengthCm, parcel.widthCm, parcel.heightCm, parcel.weightKg].some((value) => !Number.isFinite(value) || value <= 0)
          ? "Poids ou dimensions invalides." : null;
    if (reason) { excluded.push({ trackingNumber: parcel.trackingNumber, reason }); continue; }
    const key = addressKey(parcel);
    groups.set(key, [...(groups.get(key) ?? []), parcel]);
  }
  const trucks = [...snapshot.trucks].sort((a, b) => a.maxWeightG - b.maxWeightG || a.id - b.id);
  const drivers = [...snapshot.drivers].sort((a, b) => a.id - b.id);
  const routes: { truck: Truck; driver: PlanningSnapshot["drivers"][number]; parcels: Parcel[];
    stops: ProposedStop[]; grams: number; volume: number }[] = [];
  const stopGroups = [...groups.entries()].sort(([a], [b]) => compare(a, b));
  for (const [, parcels] of stopGroups) {
    const first = parcels[0]!;
    const weight = grams(parcels);
    const size = volume(parcels);
    const compatible = (truck: Truck, usedWeight = 0, usedVolume = 0) => fits(truck, parcels) &&
      usedWeight + weight <= truck.maxWeightG && usedVolume + size <= truck.maxVolumeCm3;
    // Prefer a previously opened route in the same postal sector, then the least additional load.
    const candidates = routes.filter((route) => route.stops.length < maxStops &&
      compatible(route.truck, route.grams, route.volume)).sort((a, b) => {
      const sector = (route: typeof a) => route.stops.some((stop) =>
        normalized(stop.postalCode).slice(0, 2) === normalized(first.postalCode).slice(0, 2)) ? 0 : 1;
      return sector(a) - sector(b) || a.stops.length - b.stops.length || a.truck.id - b.truck.id;
    });
    let route = candidates[0];
    if (!route && maxStops > 0 && routes.length < drivers.length) {
      const truck = trucks.find((item) => !routes.some((used) => used.truck.id === item.id) && compatible(item));
      const driver = drivers[routes.length];
      if (truck && driver) {
        route = { truck, driver, parcels: [], stops: [], grams: 0, volume: 0 };
        routes.push(route);
      }
    }
    if (!route) {
      const reason = !drivers.length ? "Aucun chauffeur sélectionné n’est disponible sur ce créneau."
        : !trucks.length ? "Aucun véhicule sélectionné ne dispose d’une capacité exploitable et d’une disponibilité suffisante."
        : maxStops < 1 ? "Créneau trop court, retour au dépôt compris."
        : !trucks.some((truck) => compatible(truck)) ? "Groupe à cette adresse incompatible avec les capacités disponibles."
        : "Ressources, nombre d’arrêts ou durée disponibles épuisés.";
      excluded.push(...parcels.map(({ trackingNumber }) => ({ trackingNumber, reason })));
      continue;
    }
    route.parcels.push(...parcels);
    route.grams += weight;
    route.volume += size;
    route.stops.push({ address: first.address.trim(), postalCode: first.postalCode.trim(),
      city: first.city.trim(), country: first.country.trim(), trackingNumbers: parcels.map((parcel) => parcel.trackingNumber) });
  }
  const tours: ProposedTour[] = routes.map((route) => ({
    driverId: route.driver.id, driverName: route.driver.name, truckId: route.truck.id, truckName: route.truck.name,
    stops: route.stops, weightKg: route.grams / 1000, volumeLitres: route.volume / 1000,
    estimatedMinutes: (route.stops.length + 1) * input.travelMinutes + route.stops.length * input.serviceMinutes,
    capacityVerified: !route.truck.fictive,
  }));
  if (tours.some((tour) => !tour.capacityVerified)) warnings.push("Certains seuils de chargement ne sont pas vérifiés pour le véhicule.");
  return { tours, excluded, warnings, considered: snapshot.parcels.length };
}
