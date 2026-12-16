import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { fetchApi } from "./api";

const driverSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/), firstName: z.string(), lastName: z.string(), phone: z.string().nullable(),
});
const assistanceSchema = z.object({
  simulated: z.literal(true), driver: driverSchema.nullable(), nearbyDriver: driverSchema.nullable(),
  distanceKm: z.number().positive().nullable(), travelMinutes: z.number().int().positive().nullable(),
});

function DriverContact({ driver, label }: {
  driver: z.infer<typeof driverSchema> | null; label: string;
}) {
  if (!driver) return <p>Aucun chauffeur actif disponible.</p>;
  const phone = driver.phone?.trim() ?? "";
  const dial = phone.replace(/[\s().-]/g, "");
  const callable = /^\+?\d{6,15}$/.test(dial);
  return <>
    <p><strong>{driver.firstName} {driver.lastName}</strong></p>
    <p className="muted">Coordonnées issues du référentiel chauffeurs.</p>
    {callable ? <a className="assistance-call" href={`tel:${dial}`}>{label} · {phone}</a> :
      <p>Téléphone absent ou non composable dans le référentiel.</p>}
  </>;
}

/** Reads SQL contacts on opening; associations and proximity are simulated, never persisted. */
export function EventAssistance({ event, getToken, onClose }: {
  event: { name?: string | undefined; description?: string | undefined };
  getToken: () => Promise<string>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [data, setData] = useState<z.infer<typeof assistanceSchema> | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [garageRequested, setGarageRequested] = useState(false);

  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.showModal();
    title.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    setData(null);
    async function load() {
      try {
        const token = await getToken();
        signal.throwIfAborted();
        const result = await fetchApi("/api/operations/system-events/assistance", assistanceSchema, { token, signal });
        if (!signal.aborted) setData(result);
      } catch (cause) {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Contacts indisponibles.");
      }
    }
    void load();
    return () => controller.abort();
  }, [getToken, retry]);

  return <dialog ref={dialog} className="planning-dialog assistance-dialog"
    aria-labelledby="event-assistance-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className="result-heading">
      <h2 id="event-assistance-title" ref={title} tabIndex={-1}>Solutions possibles</h2>
      <button type="button" onClick={onClose}>Fermer</button>
    </div>
    <h3>{event.name || "Événement sans nom"}</h3>
    <p>{event.description || "Aucune description communiquée."}</p>
    <p className="muted">Le chauffeur est associé aléatoirement à l’événement.
      Le second chauffeur est distinct ; leur lien avec l’événement et leur disponibilité restent à vérifier.</p>
    <div className="proposal-grid">
      <article className="card assistance-option" aria-labelledby="garage-assistance-title">
        <h3 id="garage-assistance-title">1. Contacter un garage</h3>
        <p><strong>Garage Assistance R4T</strong></p>
        <p>01 99 00 00 01</p>
        <p className="muted">Coordonnées non vérifiées. Aucun appel réel ne sera passé.</p>
        <button type="button" onClick={() => setGarageRequested(true)}>Préparer l’appel au garage</button>
        {garageRequested && <p role="status">Aucun appel n’a été passé.</p>}
      </article>
      <article className="card assistance-option" aria-labelledby="driver-assistance-title">
        <h3 id="driver-assistance-title">2. Appeler le chauffeur associé</h3>
        {data && <DriverContact driver={data.driver} label="Appeler le chauffeur" />}
      </article>
      <article className="card assistance-option" aria-labelledby="nearby-assistance-title">
        <h3 id="nearby-assistance-title">3. Appeler un chauffeur de renfort</h3>
        {data && <>
          <DriverContact driver={data.nearbyDriver} label="Appeler le renfort" />
          {data.nearbyDriver && data.distanceKm !== null && data.travelMinutes !== null && <>
            <p className="badge">Repère indicatif : {data.distanceKm.toLocaleString("fr-FR")} km
              {" · "}{data.travelMinutes} min</p>
            <p className="muted">Distance et durée non mesurées.</p>
          </>}
        </>}
      </article>
    </div>
    {!data && !error && <p role="status">Chargement des contacts chauffeurs…</p>}
    {error && <div>
      <p className="error" role="alert">{error}</p>
      <button type="button" onClick={() => setRetry((value) => value + 1)}>Réessayer les contacts</button>
    </div>}
    <p className="muted">Les liens d’appel ouvrent votre application téléphonique uniquement après un clic.</p>
  </dialog>;
}
