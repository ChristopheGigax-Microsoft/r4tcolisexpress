import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import type { AutomaticPlanningInput, CatalogItem } from "@r4t/contracts";
import { ApiRequestError, fetchApi } from "./api";
import { loadPlanningCatalog } from "./TourPlanning";
import { plannedInstant } from "./planning-time";

const proposalSchema = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  considered: z.number().int().nonnegative(), truncated: z.boolean(), warnings: z.array(z.string()),
  excluded: z.array(z.object({ trackingNumber: z.uuid(), reason: z.string() })),
  tours: z.array(z.object({
    driverId: z.number(), driverName: z.string(), truckId: z.number(), truckName: z.string(),
    weightKg: z.number(), volumeLitres: z.number(), estimatedMinutes: z.number(), capacityVerified: z.boolean(),
    stops: z.array(z.object({
      address: z.string(), postalCode: z.string(), city: z.string(), country: z.string(),
      trackingNumbers: z.array(z.uuid()),
    })),
  })),
});
const committedSchema = z.object({ tourIds: z.array(z.number().int().positive()).min(1) });
type Resources = {
  warehouses: Extract<CatalogItem, { kind: "warehouses" }>[];
  drivers: Extract<CatalogItem, { kind: "drivers" }>[];
  trucks: Extract<CatalogItem, { kind: "trucks" }>[];
};
const pendingSchema = z.object({
  input: z.object({
    warehouseId: z.number(), driverIds: z.array(z.number()), truckIds: z.array(z.number()),
    plannedStart: z.string(), plannedEnd: z.string(), maxStops: z.number(), travelMinutes: z.number(), serviceMinutes: z.number(),
  }),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/), key: z.uuid(),
});
type Pending = z.infer<typeof pendingSchema>;
const journalEntry = "automatic-planning";

interface AutomaticPlanningProps {
  getToken: () => Promise<string>;
  /** Shared with the employee session so an uncertain write survives closing or switching spaces. */
  commandJournal: Map<string, string>;
  onCommitted: () => void;
}

/** Preview is read-only. Only explicit confirmation creates the complete plan on the server. */
export function AutomaticPlanning(props: AutomaticPlanningProps) {
  const [open, setOpen] = useState(false);
  return <section className="card">
    <h2>Préparer les tournées</h2>
    <p>Regroupez les colis du dépôt par adresse et secteur postal, selon les ressources et capacités disponibles.</p>
    <button type="button" onClick={() => setOpen(true)}>Générer des tournées</button>
    {open && <PlanningWizard {...props} onClose={() => setOpen(false)} />}
  </section>;
}

function PlanningWizard({ getToken, commandJournal, onCommitted, onClose }: AutomaticPlanningProps & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const request = useRef<AbortController | null>(null);
  const [resources, setResources] = useState<Resources | null>(null);
  const [warehouseId, setWarehouseId] = useState("");
  const [resourceRevision, setResourceRevision] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ input: AutomaticPlanningInput; proposal: z.infer<typeof proposalSchema> } | null>(null);
  const [pending, setPending] = useState<Pending | null>(() => {
    const saved = commandJournal.get(journalEntry);
    // Only this component writes this employee-owned journal entry.
    return saved ? pendingSchema.parse(JSON.parse(saved)) : null;
  });
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState<z.infer<typeof committedSchema> | null>(null);

  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.showModal();
    title.current?.focus();
    return () => {
      request.current?.abort();
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setResources(null);
    async function load() {
      try {
        const token = await getToken();
        signal.throwIfAborted();
        const [warehouses, drivers, trucks] = await Promise.all([
          loadPlanningCatalog("warehouses", token, signal),
          loadPlanningCatalog("drivers", token, signal),
          loadPlanningCatalog("trucks", token, signal),
        ]);
        if (!signal.aborted) setResources({
          warehouses: warehouses.filter((item) => item.kind === "warehouses"),
          drivers: drivers.filter((item) => item.kind === "drivers").filter((item) => item.active),
          trucks: trucks.filter((item) => item.kind === "trucks"),
        });
      } catch (cause) {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Référentiels indisponibles.");
      }
    }
    void load();
    return () => controller.abort();
  }, [getToken, resourceRevision]);
  useEffect(() => { if (preview || result) title.current?.focus(); }, [preview, result]);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || pending || !resources) return;
    setError("");
    const data = new FormData(event.currentTarget);
    let input: AutomaticPlanningInput;
    try {
      const selected = (name: string) => data.getAll(name).map(Number);
      const driverIds = selected("driverIds");
      const truckIds = selected("truckIds");
      if (!driverIds.length || !truckIds.length || driverIds.length > 8 || truckIds.length > 8) {
        throw new Error("Choisissez entre un et huit chauffeurs et véhicules.");
      }
      const plannedStart = plannedInstant(String(data.get("plannedStart")), "Début prévu");
      const plannedEnd = plannedInstant(String(data.get("plannedEnd")), "Fin prévue");
      const minutes = (Date.parse(plannedEnd) - Date.parse(plannedStart)) / 60_000;
      if (minutes <= 0 || minutes > 720) throw new Error("Le créneau doit être croissant et ne pas dépasser douze heures.");
      input = { warehouseId: Number(warehouseId), driverIds, truckIds, plannedStart, plannedEnd,
        maxStops: Number(data.get("maxStops")), travelMinutes: Number(data.get("travelMinutes")),
        serviceMinutes: Number(data.get("serviceMinutes")) };
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Vérifiez les paramètres.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    inFlight.current = true;
    setBusy(true);
    try {
      const token = await getToken();
      controller.signal.throwIfAborted();
      const proposal = await fetchApi("/api/operations/automatic-planning/preview", proposalSchema,
        { token, method: "POST", json: input, signal: controller.signal });
      if (!controller.signal.aborted) { setPreview({ input, proposal }); setConfirmed(false); }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Calcul indisponible.");
    } finally {
      if (!controller.signal.aborted) { inFlight.current = false; setBusy(false); }
    }
  }

  async function commit() {
    if (inFlight.current || !pending && (!preview || !confirmed || !preview.proposal.tours.length)) return;
    const payload = pending ?? (preview ? {
      input: preview.input, fingerprint: preview.proposal.fingerprint, key: crypto.randomUUID(),
    } : null);
    if (!payload) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setPending(payload);
    commandJournal.set(journalEntry, JSON.stringify(payload));
    const controller = new AbortController();
    request.current = controller;
    try {
      const token = await getToken();
      controller.signal.throwIfAborted();
      const created = await fetchApi("/api/operations/automatic-planning/commit", committedSchema,
        { token, method: "POST", json: payload, signal: controller.signal });
      if (!controller.signal.aborted) {
        commandJournal.delete(journalEntry);
        setPending(null);
        setResult(created);
        onCommitted();
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiRequestError && cause.status < 500) {
          commandJournal.delete(journalEntry);
          setPending(null);
          setPreview(null);
        }
        setError(cause instanceof Error ? cause.message : "Résultat non confirmé. Renvoyez la même demande pour vérifier sa création.");
      }
    } finally {
      if (!controller.signal.aborted) { inFlight.current = false; setBusy(false); }
    }
  }

  return <dialog ref={dialog} className="planning-dialog" aria-labelledby="automatic-planning-title"
    onCancel={(event) => { event.preventDefault(); if (!inFlight.current) onClose(); }}>
    <div className="result-heading">
      <h2 id="automatic-planning-title" ref={title} tabIndex={-1}>
        {result ? "Tournées créées" : preview ? "Vérifier la proposition" : "Générer des tournées"}</h2>
      <button type="button" disabled={busy} onClick={onClose}>Fermer</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {busy && <p role="status">{pending ? "Création et confirmation serveur…" : "Calcul de la proposition…"}</p>}
    {result ? <>
      <p role="status">Création confirmée : {result.tourIds.map((id) => `tournée #${id}`).join(", ")}.</p>
      <p>Les étapes et affectations sont enregistrées. Le chauffeur doit encore confirmer le chargement puis le départ.</p>
      <button type="button" onClick={onClose}>Terminer</button>
    </> : pending ? <div className="notice">
      <p>Une demande attend sa confirmation. Ne recréez pas ces tournées : vérifiez la même demande, sans doublon.</p>
      <button type="button" disabled={busy} onClick={() => void commit()}>Vérifier la même demande</button>
    </div> : preview ? <>
      <p>Étape 2 sur 2 · {preview.proposal.considered} colis examinés · {preview.proposal.tours.length} tournée(s) proposée(s).</p>
      {preview.proposal.tours.length === 0 && <p className="notice">Aucune tournée réalisable avec cette sélection.
        Consultez les motifs ci-dessous, puis ajustez les ressources ou le créneau.</p>}
      {preview.proposal.truncated && <p className="notice">Jusqu’à 100 colis éligibles sont examinés.
        Si un véhicule de test fictif est sélectionné, les colis fictifs sont examinés en priorité.</p>}
      <ul className="notice">{preview.proposal.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
      <div className="proposal-grid">{preview.proposal.tours.map((tour, index) => <article className="card" key={tour.truckId}>
        <h3>Proposition {index + 1}</h3>
        <p>{tour.driverName} · {tour.truckName}</p>
        <p>{tour.stops.length} arrêt(s) · {tour.stops.reduce((sum, stop) => sum + stop.trackingNumbers.length, 0)} colis</p>
        <p>{tour.weightKg.toLocaleString("fr-FR")} kg · {tour.volumeLitres.toLocaleString("fr-FR")} L ·{" "}
          {tour.estimatedMinutes} min théoriques, retour compris</p>
        {!tour.capacityVerified && <p className="notice">Capacité du véhicule non vérifiée.</p>}
        <ol>{tour.stops.map((stop, position) => <li key={position}>
          {stop.address}, {stop.postalCode} {stop.city}, {stop.country} · {stop.trackingNumbers.length} colis
        </li>)}</ol>
      </article>)}</div>
      {preview.proposal.excluded.length > 0 && <section>
        <h3>Colis non affectés ({preview.proposal.excluded.length})</h3>
        <ul className="results">{preview.proposal.excluded.map((parcel) => <li key={parcel.trackingNumber}>
          <strong className="tracking-number">{parcel.trackingNumber}</strong><span>{parcel.reason}</span>
        </li>)}</ul>
      </section>}
      {preview.proposal.tours.length > 0 && <label>
        J’ai vérifié le parcours, les durées et les limites de chargement.
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
      </label>}
      <div className="run-buttons">
        <button type="button" onClick={() => { setPreview(null); setConfirmed(false); setError(""); }}>Modifier les paramètres</button>
        <button type="button" disabled={!confirmed || !preview.proposal.tours.length}
          onClick={() => void commit()}>Créer les tournées proposées</button>
      </div>
    </> : <form onSubmit={(event) => void generate(event)}>
      <p>Étape 1 sur 2 · Livraison depuis un seul dépôt. Aucun colis ni planning n’est modifié pendant le calcul.</p>
      {!resources && !error && <p role="status">Chargement des référentiels…</p>}
      {!resources && error && <button type="button" onClick={() => {
        setError(""); setResourceRevision((value) => value + 1);
      }}>Recharger les référentiels</button>}
      <fieldset disabled={busy || !resources}>
        <legend>Périmètre et créneau</legend>
        <label htmlFor="auto-warehouse">Dépôt de départ et de retour</label>
        <select id="auto-warehouse" required value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)}>
          <option value="">Choisir un dépôt</option>
          {resources?.warehouses.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.city}</option>)}
        </select>
        <label htmlFor="auto-start">Début prévu (heure de Paris)</label>
        <input id="auto-start" name="plannedStart" type="datetime-local" step={60} required />
        <label htmlFor="auto-end">Fin prévue (heure de Paris)</label>
        <input id="auto-end" name="plannedEnd" type="datetime-local" step={60} required />
      </fieldset>
      <div className="proposal-grid">
        <fieldset disabled={busy || !resources}><legend>Chauffeurs autorisés (8 maximum)</legend>
          {resources?.drivers.map((item) => <label key={item.id} className="resource-choice">
            <input type="checkbox" name="driverIds" value={item.id} />{item.firstName} {item.lastName}
          </label>)}
          {resources?.drivers.length === 0 && <p>Aucun chauffeur actif.</p>}
        </fieldset>
        <fieldset disabled={busy || !resources}><legend>Véhicules du dépôt (8 maximum)</legend>
          {resources?.trucks.filter((item) => item.warehouseId === Number(warehouseId)).map((item) =>
            <label key={`${warehouseId}-${item.id}`} className="resource-choice">
              <input type="checkbox" name="truckIds" value={item.id} />{item.name ?? "Véhicule"} · {item.registration}
            </label>)}
          {warehouseId && !resources?.trucks.some((item) => item.warehouseId === Number(warehouseId)) &&
            <p>Aucun véhicule rattaché à ce dépôt.</p>}
        </fieldset>
      </div>
      <fieldset disabled={busy || !resources}>
        <legend>Limites et hypothèses de calcul</legend>
        <label htmlFor="auto-stops">Nombre maximal d’arrêts par tournée</label>
        <input id="auto-stops" name="maxStops" type="number" min={1} max={100} defaultValue={20} required />
        <label htmlFor="auto-travel">Durée théorique par trajet, retour compris (minutes)</label>
        <input id="auto-travel" name="travelMinutes" type="number" min={1} max={120} defaultValue={10} required />
        <label htmlFor="auto-service">Durée théorique de service par arrêt (minutes)</label>
        <input id="auto-service" name="serviceMinutes" type="number" min={1} max={60} defaultValue={5} required />
        <p className="muted">Les adresses sont ordonnées par secteur postal, sans géocodage ni trafic.
          Les ressources occupées et les véhicules sans capacité complète sont écartés. Maximum 100 colis par calcul.</p>
      </fieldset>
      <button disabled={busy || !resources}>Calculer les propositions</button>
    </form>}
  </dialog>;
}
