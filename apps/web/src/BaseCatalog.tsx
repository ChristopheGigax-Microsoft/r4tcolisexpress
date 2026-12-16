import { useEffect, useState } from "react";
import { catalogKinds, type CatalogKind, type CatalogItem, type Page, type TourStop } from "@r4t/contracts";
import { catalogPageSchema, fetchApi, tourStopsSchema } from "./api";
import { TourPlanning } from "./TourPlanning";

const labels: Record<CatalogKind, string> = {
  warehouses: "Entrepôts", trucks: "Véhicules", drivers: "Chauffeurs", tours: "Tournées",
};
const date = (value: string | null) => value
  ? new Date(value).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : "Non renseignée";

/** Operations-only planned catalog; never infers vehicle capacities or completed visits. */
export function BaseCatalog({ getToken }: { getToken: () => Promise<string> }) {
  const [kind, setKind] = useState<CatalogKind>("warehouses");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<CatalogItem> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [tourId, setTourId] = useState<number | null>(null);
  const [stops, setStops] = useState<TourStop[] | null>(null);
  const [stopError, setStopError] = useState("");
  const [stopReload, setStopReload] = useState(0);
  const [notice, setNotice] = useState("");
  const selectedTour = data?.items.find((item) => item.kind === "tours" && item.id === tourId);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setTourId(null);
    setError("");
    setBusy(true);
    async function load() {
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        const result = await fetchApi(`/api/operations/catalog/${kind}?page=${page}&pageSize=25`,
          catalogPageSchema, { token, signal: controller.signal });
        if (!controller.signal.aborted) setData(result);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Lecture impossible.");
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }
    void load();
    return () => controller.abort();
  }, [getToken, kind, page, reload]);

  useEffect(() => {
    const controller = new AbortController();
    setStops(null);
    setStopError("");
    async function load() {
      if (tourId === null) return;
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        const result = await fetchApi(`/api/operations/tours/${tourId}/stops`,
          tourStopsSchema, { token, signal: controller.signal });
        if (!controller.signal.aborted) setStops(result.items);
      } catch (cause) {
        if (!controller.signal.aborted) setStopError(cause instanceof Error ? cause.message : "Étapes indisponibles.");
      }
    }
    void load();
    return () => controller.abort();
  }, [getToken, tourId, stopReload]);

  return <section className="card" aria-labelledby="catalog-title" aria-busy={busy}>
    <h2 id="catalog-title">Référentiels et tournées</h2>
    <p>Données SQL existantes. Le planning ne constitue ni une prise en charge ni une validation du chargement.</p>
    <label htmlFor="catalog-kind">Référentiel</label>
    <select id="catalog-kind" value={kind} disabled={busy} onChange={(event) => {
      const selected = catalogKinds.find((value) => value === event.target.value);
      if (selected) { setKind(selected); setPage(1); }
    }}>
      {catalogKinds.map((value) => <option key={value} value={value}>{labels[value]}</option>)}
    </select>
    <button disabled={busy} onClick={() => setReload((value) => value + 1)}>Actualiser le référentiel</button>
    {busy && <p role="status">Lecture SQL…</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {kind === "tours" && <TourPlanning key={`tour-${reload}`} getToken={getToken}
      disabled={busy || data === null} onCommitted={(result) => {
        setNotice(`Planning #${result.id} ${result.outcome === "created" ? "enregistré" : "déjà enregistré, retrouvé sans doublon"}.`);
        setReload((value) => value + 1);
      }} />}
    {kind === "trucks" && <p className="notice">
      Capacités de poids, volume et dimensions non renseignées dans Camions.
      La faisabilité du chargement n’est pas validée.</p>}
    {data && <>
      <p>{data.total} résultat(s)</p>
      {data.total === 0 && <p>{kind === "tours"
        ? "Aucune tournée enregistrée en base SQL." : "Aucun enregistrement."}</p>}
      <ul className="results">{data.items.map((item) => <li key={item.id}>
        {item.kind === "warehouses" && <><strong>{item.name} · #{item.id}</strong>
          <span>{item.city}, {item.country}</span></>}
        {item.kind === "trucks" && <><strong>{item.name ?? "Véhicule sans nom"} · #{item.id}</strong>
          <span>{item.registration} · Entrepôt de rattachement {item.warehouseId ?? "non renseigné"}</span></>}
        {item.kind === "drivers" && <><strong>{item.firstName} {item.lastName} · #{item.id}</strong>
          <span>{item.active ? "Actif" : "Inactif"}</span></>}
        {item.kind === "tours" && <>
          <button className="result-link" onClick={() => setTourId(item.id)}>Tournée #{item.id} · {item.state}</button>
          <span>Chauffeur #{item.driverId} · Véhicule #{item.truckId}</span>
          <span>{item.assignedParcels} colis affectés · {item.unplannedParcels} sans étape de collecte ni livraison</span>
          <span>Prévu (Paris) : {date(item.plannedStart)} à {date(item.plannedEnd)}</span>
          <span>Départ réel : {date(item.actualStart)} · Fin réelle : {date(item.actualEnd)}</span>
        </>}
      </li>)}</ul>
      <div className="pagination">
        <button disabled={busy || page <= 1} onClick={() => setPage((value) => value - 1)}>Précédent</button>
        <span>Page {page}</span>
        <button disabled={busy || page * data.pageSize >= data.total}
          onClick={() => setPage((value) => value + 1)}>Suivant</button>
      </div>
    </>}
    {tourId !== null && <section aria-label={`Étapes de la tournée ${tourId}`}>
      <h3>Étapes de la tournée #{tourId}</h3>
      <p className="muted">Ordre planifié, pas progression réelle ni arrêts restants.</p>
      {stopError && <p className="error" role="alert">{stopError}</p>}
      <button disabled={stops === null && !stopError} onClick={() => setStopReload((value) => value + 1)}>
        Actualiser les étapes
      </button>
      {stops === null && !stopError && <p role="status">Lecture des étapes…</p>}
      {stops?.length === 0 && <p>Aucune étape enregistrée.</p>}
      {stops && <ol className="results">{stops.map((stop) => <li key={stop.id}>
        <strong>{stop.order}. {stop.type} · {stop.city}</strong>
        <span>{stop.address}, {stop.postalCode} {stop.city}, {stop.country}</span>
        <span>Arrivée prévue (Paris) : {date(stop.plannedArrival)}</span>
        <span>{stop.collectionParcels} colis à collecter · {stop.deliveryParcels} colis à livrer</span>
      </li>)}</ol>}
      {selectedTour?.kind === "tours" && selectedTour.state === "Planifiee" &&
        selectedTour.actualStart === null && selectedTour.actualEnd === null &&
        <TourPlanning key={`stop-${tourId}-${stopReload}`} getToken={getToken} tourId={selectedTour.id}
          disabled={stops === null || !!stopError} onCommitted={(result) => {
            setNotice(`Étape #${result.id} ${result.outcome === "created" ? "enregistrée" : "déjà enregistrée, retrouvée sans doublon"}.`);
            setStopReload((value) => value + 1);
          }} />}
    </section>}
  </section>;
}
