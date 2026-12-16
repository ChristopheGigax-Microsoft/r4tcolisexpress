import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { fetchApi } from "./api";
import { EventAssistance } from "./EventAssistance";

const eventResponse = z.object({
  checkedAt: z.iso.datetime(),
  items: z.array(z.object({
    name: z.string().optional(), date: z.string().optional(), description: z.string().optional(),
  })),
});

/** Loads the organizer's 48-hour event window only on explicit request. */
export function SystemEvents({ getToken }: { getToken: () => Promise<string> }) {
  const [data, setData] = useState<z.infer<typeof eventResponse> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<z.infer<typeof eventResponse>["items"][number] | null>(null);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);

  async function load() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setError("");
    setData(null);
    try {
      const token = await getToken();
      controller.signal.throwIfAborted();
      const result = await fetchApi("/api/operations/system-events", eventResponse,
        { token, signal: controller.signal });
      if (!controller.signal.aborted) setData(result);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Lecture indisponible.");
    } finally {
      if (!controller.signal.aborted) {
        current.current = null;
        setBusy(false);
      }
    }
  }

  return <section className="card" aria-labelledby="system-events-title" aria-busy={busy}>
    <h2 id="system-events-title">Événements et incidents du système</h2>
    <p>Événements communiqués par le service organisateur sur les dernières 48 heures.
      Les descriptions ne sont pas automatiquement qualifiées comme incidents.</p>
    <button type="button" disabled={busy} onClick={() => void load()}>
      {busy ? "Chargement…" : "Consulter les événements"}
    </button>
    {busy && <p role="status">Consultation du service des événements…</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {data && <div aria-live="polite">
      <p>{data.items.length} événement(s) · Consultation : {new Date(data.checkedAt)
        .toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} (heure de Paris).</p>
      {data.items.length === 0 ? <p>Aucun événement retourné sur cette période.</p> :
        <ul className="results system-events-list" tabIndex={0} aria-label="Événements, les plus récents en premier">
          {[...data.items].reverse().map((item, index) => {
          const date = item.date && Number.isFinite(Date.parse(item.date))
            ? `${new Date(item.date).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} (Paris)`
            : item.date || "Date non communiquée";
          return <li key={index}>
            <button type="button" className="result-link system-event-link" aria-haspopup="dialog"
              onClick={() => setSelected(item)}>
              <strong>{item.name || "Événement sans nom"}</strong>
              <span>{date}</span>
              <span>{item.description || "Aucune description communiquée."}</span>
              <span className="system-event-action">Voir les 3 solutions →</span>
            </button>
          </li>;
          })}</ul>}
    </div>}
    {selected && <EventAssistance event={selected} getToken={getToken} onClose={() => setSelected(null)} />}
  </section>;
}
