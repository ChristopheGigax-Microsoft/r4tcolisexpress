import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { parcelStateLabels, parcelStates } from "@r4t/contracts";
import { z } from "zod";
import { TourSpeech } from "./TourSpeech";
import {
  ApiRequestError, listRunTours, postRunCommand, readRunTour, runOutcomes, uploadRunPhoto,
  type RunCommand, type RunOutcome, type RunPhoto, type RunScope, type RunTour, type RunTourSummary,
} from "./api";

type Stop = RunTour["stops"][number];
type Parcel = RunTour["parcels"][number];
type Read<T> = { data: T } | { error: string } | null;
type Send = (command: RunCommand) => void;

const states: Record<string, string> = {
  Planifiee: "Planifiée", EnCours: "En cours", Terminee: "Terminée", Annulee: "Annulée",
};
const outcomes: Record<RunOutcome, string> = {
  Livre: "Livré", Absent: "Destinataire absent", Refuse: "Refusé", AdresseIncorrecte: "Adresse incorrecte",
  AccesImpossible: "Accès impossible", ColisEndommage: "Colis endommagé", Autre: "Autre échec",
};
const photoTypes = ["image/jpeg", "image/png", "image/webp"];
const maxPhotoBytes = 5 * 1024 * 1024;
const maxDelayMinutes = 1440;
const writeTimeoutMs = 15_000;
const stopLabel = (stop: Stop) => `${stop.order}. ${stop.type === "Entrepot" ? "Entrepôt" : stop.type} · ${stop.city}`;
const date = (value: string) => new Date(value).toLocaleString("fr-FR", { timeZone: "Europe/Paris" });
const displayNumber = new Intl.NumberFormat("fr-FR");

function readError(cause: unknown) {
  if (cause instanceof ApiRequestError && [401, 403, 404].includes(cause.status)) {
    return "Accès non autorisé ou tournée indisponible dans cet espace.";
  }
  return "Lecture des tournées impossible. Actualisez pour réessayer.";
}

function knownRefusal(cause: unknown, retry: boolean): cause is ApiRequestError {
  if (!(cause instanceof ApiRequestError) || ![400, 401, 403, 404, 409, 412, 413, 415, 422].includes(cause.status)) {
    return false;
  }
  // A retry rejected before the server can check its idempotency key says nothing about the first request.
  return !retry || (cause.code !== "" && ![401, 403, 404].includes(cause.status));
}

function FocusedError({ message }: { message: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { ref.current?.focus(); }, [message]);
  return <p ref={ref} tabIndex={-1} role="alert" className="error">{message}</p>;
}

interface RunBoardProps {
  scope: RunScope;
  getToken: () => Promise<string>;
  /** Active employee's in-memory journal, shared across views and discarded with the session. */
  commandJournal: Map<string, string>;
}

/** Lists scoped tours and presents only the commands available in that employee space. */
export function RunBoard(props: RunBoardProps) {
  return <ScopedRunBoard key={props.scope} {...props} />;
}

function ScopedRunBoard({ scope, getToken, commandJournal }: RunBoardProps) {
  const [list, setList] = useState<Read<RunTourSummary[]>>(null);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [writing, setWriting] = useState(false);
  const prefix = useId();

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        request.signal.throwIfAborted();
        const { items } = await listRunTours(scope, token, request.signal);
        if (request.signal.aborted) return;
        setList({ data: items });
        setSelected((id) => items.some((item) => item.id === id) ? id : null);
      } catch (cause) {
        if (!request.signal.aborted) {
          setList({ error: readError(cause) });
          setSelected(null);
        }
      }
    })();
    return () => request.abort();
  }, [scope, getToken, refresh]);

  return <section id={`${scope}-run`} className="card run-board" tabIndex={-1} aria-labelledby={`${prefix}-title`}>
    <h2 id={`${prefix}-title`}>{scope === "driver" ? "Mes tournées" : "Suivi des tournées"}</h2>
    <p>{scope === "driver" ? "Seules les tournées qui vous sont attribuées sont affichées."
      : "Planifiez dans les référentiels, puis sélectionnez ici la tournée pour affecter les colis et suivre les visites."}</p>
    <div>
      <button type="button" disabled={!list || writing} onClick={() => {
        setList(null); setRefresh((value) => value + 1);
      }}>Actualiser les tournées</button>
      {list === null && <p role="status">Chargement des tournées…</p>}
      {list && "error" in list && <p role="alert" className="error">{list.error}</p>}
      {list && "data" in list && (list.data.length === 0 ? <p>Aucune tournée disponible.</p> : <>
        <label htmlFor={`${prefix}-tour`}>Tournée à ouvrir</label>
        <select id={`${prefix}-tour`} value={selected ?? ""} disabled={writing}
          onChange={(event) => setSelected(event.target.value ? Number(event.target.value) : null)}>
          <option value="">Choisir une tournée</option>
          {list.data.map((tour) => <option key={tour.id} value={tour.id}>
            Tournée #{tour.id} · Véhicule #{tour.truckId}
          </option>)}
        </select>
      </>)}
    </div>
    {selected !== null && list && "data" in list && <TourPanel key={selected} id={selected} scope={scope}
      tours={list.data} getToken={getToken} commandJournal={commandJournal} onWriting={setWriting} />}
  </section>;
}

function TourPanel({ id, scope, tours, getToken, commandJournal, onWriting }: RunBoardProps & {
  id: number;
  tours: RunTourSummary[];
  onWriting: (writing: boolean) => void;
}) {
  const [detail, setDetail] = useState<Read<RunTour>>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState<"command" | "photo" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const active = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const prefix = useId();
  const slot = `${scope}:${id}`;
  const pending = commandJournal.get(slot);

  useEffect(() => { title.current?.focus(); }, []);
  useEffect(() => () => { active.current?.abort(); }, []);
  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        request.signal.throwIfAborted();
        const data = await readRunTour(scope, id, token, request.signal);
        if (!request.signal.aborted) setDetail({ data });
      } catch (cause) {
        if (!request.signal.aborted) setDetail({ error: readError(cause) });
      }
    })();
    return () => request.abort();
  }, [scope, id, getToken, refresh]);

  function reload() {
    setDetail(null);
    setRefresh((value) => value + 1);
  }

  function begin(kind: "command" | "photo") {
    const request = new AbortController();
    active.current = request;
    setBusy(kind);
    onWriting(true);
    setError("");
    setNotice("");
    return request;
  }

  function end(request: AbortController) {
    if (request.signal.aborted) return;
    active.current = null;
    setBusy(null);
    onWriting(false);
  }

  // An unmounted or timed-out request retains its exact serialized command in the employee journal.
  async function send(body: string, retry: boolean) {
    if (active.current || (retry ? commandJournal.get(slot) !== body : commandJournal.has(slot))) return;
    const request = begin("command");
    let dispatched = false;
    try {
      const token = await getToken();
      request.signal.throwIfAborted();
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(writeTimeoutMs)]);
      commandJournal.set(slot, body);
      dispatched = true;
      await postRunCommand(scope, id, body, token, signal);
      signal.throwIfAborted();
      commandJournal.delete(slot);
      setNotice("Action confirmée par le serveur.");
      reload();
      title.current?.focus();
    } catch (cause) {
      if (request.signal.aborted) return;
      if (dispatched && knownRefusal(cause, retry)) {
        commandJournal.delete(slot);
        setError(`Action refusée. ${cause.message}`);
        reload();
      } else {
        setError(dispatched ? "Résultat non confirmé. Renvoyez uniquement la même commande."
          : "Connexion employé indisponible. Aucune commande n’a été envoyée cette fois.");
      }
    } finally { end(request); }
  }

  async function upload(trackingNumber: string, file: File) {
    if (active.current || commandJournal.has(slot) || scope !== "driver") return null;
    const request = begin("photo");
    let dispatched = false;
    try {
      const token = await getToken();
      request.signal.throwIfAborted();
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(writeTimeoutMs)]);
      dispatched = true;
      const photo = await uploadRunPhoto(id, trackingNumber, file, token, signal);
      signal.throwIfAborted();
      return photo;
    } catch (cause) {
      if (!request.signal.aborted) {
        setError(dispatched && !knownRefusal(cause, false)
          ? "Dépôt privé non confirmé. Le fichier a peut-être été reçu ; aucun renvoi automatique."
          : `Dépôt privé impossible. ${cause instanceof ApiRequestError ? cause.message : "Aucune livraison n’a été confirmée."}`);
      }
      return null;
    } finally { end(request); }
  }

  const tour = detail && "data" in detail ? detail.data : null;
  const stops = tour ? [...tour.stops].sort((a, b) => a.order - b.order) : [];
  const locked = busy !== null || pending !== undefined;
  const submit: Send = (command) => {
    if (!tour || active.current || commandJournal.has(slot)) return;
    if (!globalThis.crypto?.randomUUID) {
      setError("Impossible de sécuriser la commande. Ouvrez le Cockpit via HTTPS.");
      return;
    }
    void send(JSON.stringify({ key: crypto.randomUUID(), revision: tour.revision, ...command }), false);
  };

  return <section aria-labelledby={`${prefix}-title`} className="run-detail">
    <h3 id={`${prefix}-title`} tabIndex={-1} ref={title}>Tournée #{id}</h3>
    <button type="button" disabled={detail === null || locked} onClick={reload}>Actualiser cette tournée</button>
    {busy && <p role="status">{busy === "photo" ? "Dépôt privé en cours…" : "Confirmation serveur en cours…"}</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <FocusedError message={error} />}
    {pending && !busy && <div className="notice">
      <p>Une commande attend sa confirmation. Aucune autre commande ne sera envoyée pour cette tournée.</p>
      <button type="button" onClick={() => void send(pending, true)}>Renvoyer la même commande</button>
    </div>}
    {detail === null && <p role="status">Lecture de la tournée…</p>}
    {detail && "error" in detail && <p role="alert" className="error">{detail.error}</p>}
    {tour && <>
      <p>{states[tour.state] ?? tour.state} · Véhicule #{tour.truckId}
        {scope === "operations" && <> · Chauffeur #{tour.driverId}</>}</p>
      <p className="muted">{tour.capacity
        ? <>
          {tour.capacity.fictive ? "Seuils de contrôle du chargement" : "Capacité déclarée"}
          {" : "}{displayNumber.format(tour.capacity.maxWeightG / 1000)} kg ·{" "}
          {displayNumber.format(tour.capacity.maxVolumeCm3 / 1000)} L
          {tour.capacity.fictive ? " · Capacité du véhicule non vérifiée." : ` · Source : ${tour.capacity.source}`}
        </>
        : "Capacité non renseignée."}</p>
      {scope === "driver" && <TourSpeech tour={tour} />}
      <h4>Visites</h4>
      {stops.length === 0 ? <p>Aucune visite planifiée.</p> : <ol className="results">
        {stops.map((stop) => <li key={stop.id}>
          <strong>{stopLabel(stop)}</strong><span>{stop.address}</span>
          <span>{stop.closedAt ? `Clôturée le ${date(stop.closedAt)}` : stop.arrivedAt
            ? `Arrivée le ${date(stop.arrivedAt)}` : "À faire"}</span>
        </li>)}
      </ol>}
      <h4>Colis affectés</h4>
      {tour.parcels.length === 0 ? <p>Aucun colis affecté.</p> : <ul className="results">
        {tour.parcels.map((parcel) => {
          const state = parcelStates.find((item) => item === parcel.state);
          const outcome = runOutcomes.find((item) => item === parcel.outcome);
          const delivery = stops.find((stop) => stop.id === parcel.deliveryStopId);
          const collection = stops.find((stop) => stop.id === parcel.collectionStopId);
          return <li key={parcel.trackingNumber}>
            <strong className="tracking-number">{parcel.trackingNumber}</strong>
            <span>{state ? parcelStateLabels[state] : parcel.state} ·{" "}
              {parcel.unloaded ? "Déchargé" : parcel.charged ? "Chargé" : "Non chargé"}</span>
            {delivery && <span>Livraison : {stopLabel(delivery)}</span>}
            {collection && <span>Collecte : {stopLabel(collection)}</span>}
            {parcel.outcome && <span>Tentative : {outcome ? outcomes[outcome] : parcel.outcome}</span>}
            {scope === "driver" && parcel.recipientName && <span>Destinataire : {parcel.recipientName}</span>}
            {scope === "driver" && parcel.recipientPhone && <span>Téléphone : {parcel.recipientPhone}</span>}
          </li>;
        })}
      </ul>}
      <h4>Incidents</h4>
      {tour.incidents.length === 0 ? <p>Aucun incident enregistré.</p> : <ul className="results">
        {tour.incidents.map((incident) => <li key={incident.id}>
          <strong>{incident.kind === "Replanification" ? "Replanification" : incident.kind} #{incident.id}</strong>
          <span>{incident.reason} · Ouvert le {date(incident.startsAt)}</span>
          {incident.endsAt && <span>Fin prévue : {date(incident.endsAt)}</span>}
          <span>{incident.resolvedAt ? `Résolu le ${date(incident.resolvedAt)}` : "Non résolu"}</span>
          {scope === "driver" && incident.kind === "Retard" && !incident.resolvedAt &&
            <button type="button" disabled={locked} onClick={() => submit({ kind: "resolveDelay", incidentId: incident.id })}>
              Résoudre le retard #{incident.id}
            </button>}
        </li>)}
      </ul>}
      {scope === "operations"
        ? <OperationsActions tour={tour} tours={tours} stops={stops} disabled={locked} submit={submit} />
        : <DriverActions tour={tour} stops={stops} disabled={locked} submit={submit} upload={upload} />}
    </>}
  </section>;
}

function LockedForm({ label, disabled, submit, children }: {
  label: string;
  disabled: boolean;
  submit: (data: FormData) => void;
  children: ReactNode;
}) {
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled) submit(new FormData(event.currentTarget));
  }
  return <form className="run-form" aria-label={label} onSubmit={onSubmit}>
    <fieldset disabled={disabled}><legend>{label}</legend>{children}</fieldset>
  </form>;
}

function OperationsActions({ tour, tours, stops, disabled, submit }: {
  tour: RunTour; tours: RunTourSummary[]; stops: Stop[]; disabled: boolean; submit: Send;
}) {
  const prefix = useId();
  const [tracking, setTracking] = useState("");
  const [invalid, setInvalid] = useState(false);
  const remaining = stops.filter((stop) => !stop.arrivedAt && !stop.closedAt);
  const deliveries = remaining.filter((stop) => stop.type === "Livraison");
  const sources = tours.filter((item) => item.id !== tour.id && item.state === "Planifiee");
  return <>
    {tour.state === "Planifiee" && deliveries.length > 0 &&
      <LockedForm label="Affecter un colis" disabled={disabled} submit={(data) => {
        const trackingNumber = tracking.trim();
        const deliveryStopId = Number(data.get("delivery"));
        const source = sources.find((item) => item.id === Number(data.get("source")));
        if (!z.uuid().safeParse(trackingNumber).success) { setInvalid(true); return; }
        if (!deliveries.some((stop) => stop.id === deliveryStopId)) return;
        submit({ kind: "assign", trackingNumber, deliveryStopId,
          ...(source ? { source: { tourId: source.id, revision: source.revision } } : {}) });
      }}>
        <label htmlFor={`${prefix}-tracking`}>Numéro de suivi UUID</label>
        <input id={`${prefix}-tracking`} required maxLength={36} spellCheck={false} autoComplete="off"
          pattern="[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}"
          value={tracking} aria-invalid={invalid} aria-describedby={invalid ? `${prefix}-invalid` : undefined}
          onChange={(event) => { setTracking(event.target.value); setInvalid(false); }} />
        {invalid && <p id={`${prefix}-invalid`} role="alert" className="error">
          Saisissez le numéro UUID complet, avec ses tirets.
        </p>}
        <label htmlFor={`${prefix}-delivery`}>Étape de livraison</label>
        <select id={`${prefix}-delivery`} name="delivery" required defaultValue="">
          <option value="">Choisir une étape</option>
          {deliveries.map((stop) => <option key={stop.id} value={stop.id}>{stopLabel(stop)}</option>)}
        </select>
        {sources.length > 0 && <>
          <label htmlFor={`${prefix}-source`}>Tournée d’origine (uniquement en cas de transfert)</label>
          <select id={`${prefix}-source`} name="source">
            <option value="">Aucun transfert</option>
            {sources.map((item) => <option key={item.id} value={item.id}>Tournée #{item.id}</option>)}
          </select>
        </>}
        <button>Affecter le colis</button>
      </LockedForm>}
    {["Planifiee", "EnCours"].includes(tour.state) && remaining.length > 1 && remaining.length <= 180 &&
      <Reorder stops={remaining} disabled={disabled} submit={submit} />}
  </>;
}

function Reorder({ stops, disabled, submit }: { stops: Stop[]; disabled: boolean; submit: Send }) {
  const [draft, setDraft] = useState(stops);
  return <LockedForm label="Modifier l’ordre des visites restantes" disabled={disabled}
    submit={() => submit({ kind: "reorder", stopIds: draft.map((stop) => stop.id) })}>
    <ol className="run-order">{draft.map((stop, index) => <li key={stop.id}>
      <span>{index + 1}. {stop.type} · {stop.city}</span>
      <div className="run-buttons">
        {([-1, 1] as const).map((direction) => <button key={direction} type="button"
          aria-label={`${direction === -1 ? "Monter" : "Descendre"} : ${stopLabel(stop)}`}
          disabled={!draft[index + direction]} onClick={() => {
            const target = draft[index + direction];
            if (!target) return;
            setDraft(draft.map((item, position) => position === index ? target
              : position === index + direction ? stop : item));
          }}>{direction === -1 ? "Monter" : "Descendre"}</button>)}
      </div>
    </li>)}</ol>
    <button disabled={draft.every((stop, index) => stop.id === stops[index]?.id)}>Enregistrer le nouvel ordre</button>
  </LockedForm>;
}

type Upload = (trackingNumber: string, file: File) => Promise<RunPhoto | null>;

function DriverActions({ tour, stops, disabled, submit, upload }: {
  tour: RunTour; stops: Stop[]; disabled: boolean; submit: Send; upload: Upload;
}) {
  const prefix = useId();
  const planned = tour.state === "Planifiee";
  const underway = tour.state === "EnCours";
  const hasOpenDelay = tour.incidents.some((incident) => incident.kind === "Retard" && !incident.resolvedAt);
  const current = underway ? stops.find((stop) => !stop.closedAt) : undefined;
  const loadable = tour.parcels.filter((parcel) => !parcel.charged && !parcel.unloaded &&
    (planned ? parcel.collectionStopId === null : current?.arrivedAt && parcel.collectionStopId === current.id));
  const deliverable = current?.arrivedAt && current.type === "Livraison" ? tour.parcels.filter((parcel) =>
    parcel.deliveryStopId === current.id && parcel.state === "EnLivraison" &&
    parcel.charged && !parcel.unloaded && !parcel.outcome) : [];
  const returns = tour.state === "Terminee" ? tour.parcels.filter((parcel) =>
    parcel.charged && !parcel.unloaded && parcel.outcome !== null && parcel.outcome !== "Livre") : [];

  return <>
    {loadable.length > 0 && <LockedForm label="Charger un colis affecté" disabled={disabled}
      submit={(data) => {
        const parcel = loadable.find((item) => item.trackingNumber === data.get("tracking"));
        if (parcel) submit({ kind: "load", trackingNumber: parcel.trackingNumber });
      }}>
      <label htmlFor={`${prefix}-load`}>Colis à charger</label>
      <select id={`${prefix}-load`} name="tracking">
        {loadable.map((parcel) => <option key={parcel.trackingNumber}>{parcel.trackingNumber}</option>)}
      </select>
      <button>Enregistrer le chargement</button>
    </LockedForm>}
    {planned && <>
      {loadable.length > 0 && <p>Enregistrez les chargements avant de démarrer.</p>}
      <button type="button" disabled={disabled || loadable.length > 0} onClick={() => submit({ kind: "start" })}>
        Démarrer la tournée
      </button>
    </>}
    {current && <section className="run-current" aria-label="Visite en cours">
      <h4>Visite en cours : {stopLabel(current)}</h4>
      {!current.arrivedAt ? <button type="button" disabled={disabled}
        onClick={() => submit({ kind: "arrive", stopId: current.id })}>Enregistrer l’arrivée</button> : <>
        {deliverable.length > 0 && <AttemptForm parcels={deliverable} disabled={disabled} submit={submit} upload={upload} />}
        <button type="button" disabled={disabled}
          onClick={() => submit({ kind: "close", stopId: current.id })}>Clôturer la visite</button>
      </>}
    </section>}
    {returns.length > 0 && (tour.depotId ? <LockedForm label={`Déchargement au dépôt #${tour.depotId}`}
      disabled={disabled} submit={(data) => {
        const parcel = returns.find((item) => item.trackingNumber === data.get("tracking"));
        if (parcel) submit({ kind: "unload", trackingNumber: parcel.trackingNumber });
      }}>
      <label htmlFor={`${prefix}-return`}>Colis physiquement remis au dépôt de départ</label>
      <select id={`${prefix}-return`} name="tracking">
        {returns.map((parcel) => <option key={parcel.trackingNumber}>{parcel.trackingNumber}</option>)}
      </select>
      <button>Confirmer le déchargement</button>
    </LockedForm> : <p>Aucun dépôt de départ n’est renseigné. Le chargement reste sous la garde du chauffeur.</p>)}
    {underway && hasOpenDelay && <p>Résolvez le retard ouvert avant d’en signaler un autre.</p>}
    {underway && !hasOpenDelay && <LockedForm label="Signaler un retard" disabled={disabled}
      submit={(data) => {
        const minutes = Number(data.get("minutes"));
        const reason = String(data.get("reason") ?? "").trim();
        if (Number.isSafeInteger(minutes) && minutes > 0 && minutes <= maxDelayMinutes && reason) {
          submit({ kind: "delay", minutes, reason });
        }
      }}>
      <label htmlFor={`${prefix}-minutes`}>Durée du retard (minutes)</label>
      <input id={`${prefix}-minutes`} name="minutes" type="number" min={1} max={maxDelayMinutes} step={1} required />
      <label htmlFor={`${prefix}-reason`}>Motif interne du retard</label>
      <input id={`${prefix}-reason`} name="reason" maxLength={500} required pattern={".*\\S.*"} />
      <button>Enregistrer le retard</button>
    </LockedForm>}
  </>;
}

function AttemptForm({ parcels, disabled, submit, upload }: {
  parcels: Parcel[]; disabled: boolean; submit: Send; upload: Upload;
}) {
  const prefix = useId();
  const [trackingNumber, setTracking] = useState(parcels[0]?.trackingNumber ?? "");
  const [outcome, setOutcome] = useState<RunOutcome>("Livre");
  const [recipientName, setRecipientName] = useState("");
  const [photo, setPhoto] = useState<RunPhoto | null>(null);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!photo) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(photo.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [photo]);

  function clearPhoto() {
    setPhoto(null);
    setExpired(false);
    setError("");
    if (fileInput.current) fileInput.current.value = "";
  }

  async function stage() {
    const file = fileInput.current?.files?.[0];
    if (disabled || (photo && !expired)) return;
    if (!file || !photoTypes.includes(file.type) || !file.size || file.size > maxPhotoBytes) {
      setError("Sélectionnez une photo JPEG, PNG ou WebP de 5 Mio maximum.");
      return;
    }
    clearPhoto();
    const result = await upload(trackingNumber, file);
    if (result) {
      setPhoto(result);
      setExpired(Date.parse(result.expiresAt) <= Date.now());
    }
  }

  return <LockedForm label="Enregistrer une tentative" disabled={disabled} submit={() => {
    if (outcome !== "Livre") { submit({ kind: "attempt", trackingNumber, outcome }); return; }
    const name = recipientName.trim();
    if (!name || !photo || Date.parse(photo.expiresAt) <= Date.now()) {
      setError("Un nom de réception et un dépôt privé valide sont nécessaires pour confirmer la livraison.");
      return;
    }
    submit({ kind: "attempt", trackingNumber, outcome, recipientName: name, depositId: photo.id });
  }}>
    <label htmlFor={`${prefix}-parcel`}>Colis présenté</label>
    <select id={`${prefix}-parcel`} value={trackingNumber}
      onChange={(event) => { clearPhoto(); setRecipientName(""); setTracking(event.target.value); }}>
      {parcels.map((parcel) => <option key={parcel.trackingNumber}>{parcel.trackingNumber}</option>)}
    </select>
    <label htmlFor={`${prefix}-outcome`}>Résultat de la tentative</label>
    <select id={`${prefix}-outcome`} value={outcome} onChange={(event) => {
      const next = runOutcomes.find((item) => item === event.target.value);
      if (next) { clearPhoto(); setRecipientName(""); setOutcome(next); }
    }}>
      {runOutcomes.map((item) => <option key={item} value={item}>{outcomes[item]}</option>)}
    </select>
    {outcome === "Livre" && <>
      <label htmlFor={`${prefix}-recipient`}>Nom de la personne ayant réceptionné le colis</label>
      <input id={`${prefix}-recipient`} value={recipientName} required maxLength={200} autoComplete="off"
        onChange={(event) => setRecipientName(event.target.value)} />
      <label htmlFor={`${prefix}-file`}>Photo privée JPEG, PNG ou WebP (5 Mio maximum)</label>
      <input id={`${prefix}-file`} ref={fileInput} type="file" capture="environment"
        disabled={photo !== null && !expired} accept={photoTypes.join(",")} />
      <button type="button" disabled={photo !== null && !expired} onClick={() => void stage()}>Déposer la photo privée</button>
      {photo && (expired ? <p role="alert">Dépôt expiré. Sélectionnez une nouvelle photo.</p>
        : <p role="status">Dépôt privé confirmé jusqu’au {date(photo.expiresAt)} (Paris). Livraison non confirmée.</p>)}
    </>}
    {error && <FocusedError message={error} />}
    <button disabled={outcome === "Livre" && (!photo || expired || !recipientName.trim())}>
      {outcome === "Livre" ? "Confirmer la livraison" : "Enregistrer l’échec"}
    </button>
  </LockedForm>;
}
