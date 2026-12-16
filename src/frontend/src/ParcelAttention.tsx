import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { parcelStateLabels, type ParcelSummary } from "@r4t/contracts";
import { fetchApi, parcelSchema } from "./api";

const response = z.object({
  checkedAt: z.iso.datetime(), hours: z.number(), total: z.number(), page: z.number(), pageSize: z.number(),
  items: z.array(parcelSchema.extend({ lastEventAt: z.iso.datetime().nullable() })),
});

/** Read-only operations candidates; absence of a recent event never opens a case or declares a loss. */
export function ParcelAttention({ getToken, onSelect }: {
  getToken: () => Promise<string>; onSelect: (parcel: ParcelSummary) => void;
}) {
  const [hours, setHours] = useState("");
  const [criteria, setCriteria] = useState<{ hours: number; page: number } | null>(null);
  const [data, setData] = useState<z.infer<typeof response> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!criteria) {
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    setData(null);
    setError("");
    setBusy(true);
    void (async () => {
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        const params = new URLSearchParams({ hours: String(criteria.hours), page: String(criteria.page), pageSize: "25" });
        const value = await fetchApi(`/api/operations/attention/parcels?${params}`, response,
          { token, signal: controller.signal });
        if (!controller.signal.aborted) setData(value);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Lecture indisponible.");
      } finally { if (!controller.signal.aborted) setBusy(false); }
    })();
    return () => controller.abort();
  }, [criteria, getToken]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = Number(hours);
    if (!Number.isInteger(value) || value < 1 || value > 8760) {
      setError("Indiquez un seuil entier entre 1 et 8 760 heures.");
      return;
    }
    setCriteria({ hours: value, page: 1 });
  }
  return <section className="card" aria-labelledby="attention-title" aria-busy={busy}>
    <h2 id="attention-title">Colis à examiner</h2>
    <p>Colis déclarés perdus et colis actifs sans jalon ou sans jalon récent.
      Ce filtre ne déclare pas de perte et ne crée pas de dossier de recherche.</p>
    <form onSubmit={submit}>
      <label htmlFor="attention-hours">Ancienneté du dernier jalon (heures, de 1 à 8 760)</label>
      <input id="attention-hours" type="number" min="1" max="8760" step="1" required
        value={hours} onChange={(event) => { setHours(event.target.value); setCriteria(null); setData(null); setError(""); }} />
      <button disabled={busy}>Rechercher les colis à examiner</button>
    </form>
    {busy && <p role="status">Lecture SQL…</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {data && <>
      <p>{data.total} résultat(s), seuil choisi : {data.hours} h. Consultation : {new Date(data.checkedAt)
        .toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} (heure de Paris).</p>
      <ul className="results">{data.items.map((item) => <li key={item.id}>
        <button className="result-link" onClick={() => onSelect(item)}>{item.trackingNumber}</button>
        <span>{parcelStateLabels[item.state]} · {item.lastEventAt
          ? `Dernier jalon : ${new Date(item.lastEventAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} (Paris)`
          : "Aucun jalon enregistré"}</span>
      </li>)}</ul>
      {data.total === 0 && <p>Aucun colis correspondant à ce filtre.</p>}
      <div className="pagination">
        <button disabled={busy || data.page <= 1} onClick={() => setCriteria({ hours: data.hours, page: data.page - 1 })}>Précédent</button>
        <span>Page {data.page}</span>
        <button disabled={busy || data.page * data.pageSize >= data.total}
          onClick={() => setCriteria({ hours: data.hours, page: data.page + 1 })}>Suivant</button>
      </div>
    </>}
  </section>;
}
