import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { stopTypes, type CatalogItem, type PlannedStopInput, type PlannedTourInput } from "@r4t/contracts";
import { z } from "zod";
import { catalogPageSchema, fetchApi } from "./api";
import { plannedInstant } from "./planning-time";

const confirmation = z.object({ id: z.number().int().positive(), outcome: z.enum(["created", "existing"]) });

type ResourceOption = { id: number; label: string };
type PlanningResources = { drivers: ResourceOption[]; trucks: ResourceOption[] };

/** Reads the full protected reference list, rather than only the page currently shown in the catalog. */
export async function loadPlanningCatalog(kind: "drivers" | "trucks" | "warehouses", token: string, signal: AbortSignal) {
  const items: CatalogItem[] = [];
  const pageSize = 100;
  for (let page = 1; ; page += 1) {
    const result = await fetchApi(`/api/operations/catalog/${kind}?page=${page}&pageSize=${pageSize}`,
      catalogPageSchema, { token, signal });
    items.push(...result.items);
    if (page * pageSize >= result.total) return items;
  }
}

interface TourPlanningProps {
  getToken: () => Promise<string>;
  disabled: boolean;
  /** Omit for a new tour; otherwise adds only a planned stop, never changes an existing one. */
  tourId?: number;
  /** Runs after a confirmed response only; caller refreshes SQL and remounts this form. */
  onCommitted: (result: z.infer<typeof confirmation>) => void;
}

/** Uncertain writes lock the form until its owner completes a fresh read and remounts it. */
export function TourPlanning({ getToken, disabled, tourId, onCommitted }: TourPlanningProps) {
  const prefix = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [resources, setResources] = useState<PlanningResources | null>(null);
  const [resourceError, setResourceError] = useState("");
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);
  useEffect(() => {
    if (tourId !== undefined) return;
    const controller = new AbortController();
    const { signal } = controller;
    setResources(null);
    setResourceError("");
    async function load() {
      try {
        const token = await getToken();
        signal.throwIfAborted();
        const [drivers, trucks] = await Promise.all([
          loadPlanningCatalog("drivers", token, signal),
          loadPlanningCatalog("trucks", token, signal),
        ]);
        if (!signal.aborted) setResources({
          drivers: drivers.flatMap((item) => item.kind === "drivers" && item.active
            ? [{ id: item.id, label: `${item.firstName} ${item.lastName} · #${item.id}` }] : []),
          trucks: trucks.flatMap((item) => item.kind === "trucks"
            ? [{ id: item.id, label: `${item.name ?? "Véhicule sans nom"} · ${item.registration} · #${item.id}` }] : []),
        });
      } catch (cause) {
        if (!signal.aborted) {
          setResourceError(cause instanceof Error && cause.message ? cause.message : "Lecture impossible.");
          controller.abort();
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [getToken, tourId]);

  const resourcesReady = tourId !== undefined ||
    (resources !== null && resources.drivers.length > 0 && resources.trucks.length > 0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || uncertain || disabled || !resourcesReady) return;
    const data = new FormData(event.currentTarget);
    setError("");
    let path: string;
    let json: PlannedTourInput | PlannedStopInput;
    try {
      const field = (name: string) => {
        const value = data.get(name);
        if (typeof value !== "string") throw new Error("Champ obligatoire manquant.");
        return value.trim();
      };
      if (tourId === undefined) {
        const driverId = Number(field("driverId"));
        const truckId = Number(field("truckId"));
        if (!resources?.drivers.some(({ id }) => id === driverId) ||
          !resources.trucks.some(({ id }) => id === truckId)) {
          setError("Choisissez un chauffeur actif et un véhicule dans les listes.");
          return;
        }
        const plannedStart = plannedInstant(field("plannedStart"), "Début prévu");
        const plannedEnd = plannedInstant(field("plannedEnd"), "Fin prévue");
        if (plannedEnd <= plannedStart) throw new Error("La fin prévue doit être après le début prévu.");
        path = "/api/operations/planned-tours";
        json = { driverId, truckId, plannedStart, plannedEnd };
      } else {
        path = `/api/operations/tours/${tourId}/stops/${encodeURIComponent(field("order"))}`;
        json = { type: z.enum(stopTypes).parse(field("type")), address: field("address"),
          postalCode: field("postalCode"), city: field("city"), country: field("country") };
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Vérifiez les champs du formulaire.");
      return;
    }

    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    try {
      const token = await getToken();
      if (controller.signal.aborted) return;
      const result = await fetchApi(path, confirmation,
        { token, method: "PUT", json, signal: controller.signal });
      if (!controller.signal.aborted) onCommitted(result);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setUncertain(true);
        setError(`Action non confirmée. Relisez le référentiel ou les étapes avant une nouvelle saisie. ${
          cause instanceof Error ? cause.message : "Réponse indisponible."}`);
      }
    } finally {
      if (!controller.signal.aborted) { inFlight.current = null; setBusy(false); }
    }
  }

  const stopFields = [
    { name: "order", label: "Ordre de la nouvelle étape", numeric: true, length: 10 },
    { name: "address", label: "Adresse de l’étape", numeric: false, length: 255 },
    { name: "postalCode", label: "Code postal de l’étape", numeric: false, length: 20 },
    { name: "city", label: "Ville de l’étape", numeric: false, length: 100 },
    { name: "country", label: "Pays de l’étape", numeric: false, length: 100 },
  ];

  return <form className="search" aria-label={tourId === undefined ? "Planifier une tournée" : "Ajouter une étape"}
    aria-busy={busy || (tourId === undefined && resources === null && !resourceError)}
    onSubmit={(event) => void submit(event)}>
    <h3>{tourId === undefined ? "Planifier une tournée vide" : "Ajouter une étape planifiée"}</h3>
    <p>Aucun colis affecté, aucun départ réel et aucune capacité de chargement validée.</p>
    {tourId === undefined && <>
      <p>Choisissez les dates et heures du créneau en heure de Paris.
        La disponibilité du chauffeur et du véhicule sera vérifiée à l’enregistrement.</p>
      {resourceError ? <p role="alert" className="error">
        Impossible de charger les chauffeurs et véhicules : {resourceError} Utilisez « Actualiser le référentiel ».
      </p> : resources === null ? <p role="status">Chargement des chauffeurs et véhicules…</p> : <>
        {resources.drivers.length === 0 && <p>Aucun chauffeur actif dans le référentiel.</p>}
        {resources.trucks.length === 0 && <p>Aucun véhicule dans le référentiel.</p>}
      </>}
    </>}
    <fieldset disabled={disabled || busy || uncertain || !resourcesReady}>
      <legend>{tourId === undefined ? "Réservation des ressources" : "Emplacement libre uniquement"}</legend>
      {tourId === undefined && <>
        <label htmlFor={`${prefix}-driver`}>Chauffeur actif</label>
        <select id={`${prefix}-driver`} name="driverId" required defaultValue="">
          <option value="">Choisir un chauffeur</option>
          {resources?.drivers.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
        <label htmlFor={`${prefix}-truck`}>Véhicule</label>
        <select id={`${prefix}-truck`} name="truckId" required defaultValue="">
          <option value="">Choisir un véhicule</option>
          {resources?.trucks.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
        <label htmlFor={`${prefix}-start`}>Début prévu (heure de Paris)</label>
        <input id={`${prefix}-start`} name="plannedStart" type="datetime-local" step={60} required />
        <label htmlFor={`${prefix}-end`}>Fin prévue (heure de Paris)</label>
        <input id={`${prefix}-end`} name="plannedEnd" type="datetime-local" step={60} required />
      </>}
      {tourId !== undefined && <>
        {stopFields.map((field) => <div key={field.name}>
          <label htmlFor={`${prefix}-${field.name}`}>{field.label}</label>
          <input id={`${prefix}-${field.name}`} name={field.name} required
            type={field.numeric ? "number" : "text"} maxLength={field.length}
            {...(field.numeric ? { min: 1, max: 2_147_483_647, step: 1 } : {})} />
        </div>)}
        <label htmlFor={`${prefix}-type`}>Type d’étape</label>
        <select id={`${prefix}-type`} name="type">
          {stopTypes.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
      </>}
      <button>{busy ? "Confirmation serveur…" : tourId === undefined ? "Enregistrer le planning" : "Enregistrer l’étape"}</button>
    </fieldset>
    {error && <p className="error" role="alert">{error}</p>}
  </form>;
}
