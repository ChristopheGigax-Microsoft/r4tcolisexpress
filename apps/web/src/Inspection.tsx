import { useEffect, useRef, useState } from "react";
import { parcelStateLabels, type ParcelSummary, type ParcelHistoryEntry, type SenderSummary,
  type SenderDetail, type Page, type VersionedParcel } from "@r4t/contracts";
import { fetchApi, historySchema, senderDetailSchema, parcelPageSchema, versionedParcelSchema } from "./api";
import { ParcelTransit } from "./ParcelTransit";

export type InspectionSelection =
  | { kind: "parcel"; parcel: ParcelSummary }
  | { kind: "sender"; sender: SenderSummary };

interface InspectionProps {
  selection: InspectionSelection;
  /** Returns a current access token; never persist it in a URL or rendered markup. */
  getToken: () => Promise<string>;
  onClose: () => void;
  onSelectParcel: (parcel: ParcelSummary) => void;
}

/** Protected detail; aborts stale reads when the selected entity changes. */
export function Inspection({ selection, getToken, onClose, onSelectParcel }: InspectionProps) {
  const [history, setHistory] = useState<ParcelHistoryEntry[] | null>(null);
  const [parcel, setParcel] = useState<VersionedParcel | null>(null);
  const [sender, setSender] = useState<SenderDetail | null>(null);
  const [parcels, setParcels] = useState<Page<ParcelSummary> | null>(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const senderId = selection.kind === "sender" ? selection.sender.id : null;
  const trackingNumber = selection.kind === "parcel" ? selection.parcel.trackingNumber : null;
  useEffect(() => { setPage(1); setNotice(""); heading.current?.focus(); }, [senderId, trackingNumber]);
  useEffect(() => {
    const controller = new AbortController();
    setHistory(null);
    setParcel(null);
    setSender(null);
    setParcels(null);
    setError("");
    setBusy(true);
    async function load() {
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        const options = { token, signal: controller.signal };
        if (trackingNumber) {
          const encoded = encodeURIComponent(trackingNumber);
          const [current, events] = await Promise.all([
            fetchApi(`/api/operations/parcels/${encoded}`, versionedParcelSchema, options),
            fetchApi(`/api/operations/parcels/${encoded}/history`, historySchema, options),
          ]);
          if (!controller.signal.aborted) { setParcel(current); setHistory(events.items); }
        } else if (senderId) {
          const [detail, parcelList] = await Promise.all([
            fetchApi(`/api/operations/senders/${senderId}`, senderDetailSchema, options),
            fetchApi(`/api/operations/parcels?senderId=${senderId}&page=${page}&pageSize=25`,
              parcelPageSchema, options),
          ]);
          if (!controller.signal.aborted) { setSender(detail); setParcels(parcelList); }
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Fiche indisponible.");
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }
    void load();
    return () => controller.abort();
  }, [senderId, trackingNumber, page, getToken, reload]);

  return <section className="card inspection" aria-labelledby="inspection-title" aria-busy={busy}>
    <div className="result-heading">
      <h2 id="inspection-title" tabIndex={-1} ref={heading}>
        {selection.kind === "parcel" ? "Fiche colis et historique" : "Fiche expéditeur"}
      </h2>
      <div>
        <button disabled={busy} onClick={() => setReload((value) => value + 1)}>Relire la fiche</button>
        <button onClick={onClose}>Fermer la fiche</button>
      </div>
    </div>
    {busy && <p role="status">Chargement de la fiche…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {selection.kind === "parcel" && <>
      <p className="tracking-number">{selection.parcel.trackingNumber}</p>
      {parcel && <p>{parcelStateLabels[parcel.state]} · Expéditeur #{parcel.senderId}</p>}
      {parcel && <ParcelTransit key={`${parcel.trackingNumber}-${reload}`} parcel={parcel} getToken={getToken}
        onCommitted={() => {
          setNotice("Passage en transit confirmé par le serveur.");
          setReload((value) => value + 1);
        }} />}
      {history && <ol className="results">{history.map((event) => <li key={event.id}>
        <strong>{parcelStateLabels[event.state]}</strong>
        <time dateTime={event.recordedAt}>{new Date(event.recordedAt).toLocaleString("fr-FR", {
          timeZone: "Europe/Paris",
        })} (Paris)</time>
      </li>)}</ol>}
      {history?.length === 0 && <p>Aucun événement enregistré.</p>}
      <p className="muted">L’historique existant n’est pas garanti immuable.
        Aucune réécriture n’est disponible dans le Cockpit.</p>
    </>}
    {sender && <dl>
      <dt>Expéditeur</dt><dd>{sender.name} · #{sender.id}</dd>
      <dt>Adresse</dt><dd>{sender.address}, {sender.postalCode} {sender.city}, {sender.country}</dd>
      <dt>Coordonnées</dt><dd>{sender.phone ?? "Téléphone non renseigné"} · {sender.email ?? "Courriel non renseigné"}</dd>
    </dl>}
    {parcels && <>
      <h3>Colis de cet expéditeur ({parcels.total})</h3>
      {parcels.total === 0 && <p>Aucun colis associé. L’expéditeur reste consultable.</p>}
      <ul className="results">{parcels.items.map((parcel) => <li key={parcel.id}>
        <button className="result-link" onClick={() => onSelectParcel(parcel)}>
          {parcel.trackingNumber} · {parcelStateLabels[parcel.state]}
        </button>
      </li>)}</ul>
      <div className="pagination">
        <button disabled={busy || page <= 1} onClick={() => setPage((value) => value - 1)}>Précédent</button>
        <span>Page {page}</span>
        <button disabled={busy || page * parcels.pageSize >= parcels.total}
          onClick={() => setPage((value) => value + 1)}>Suivant</button>
      </div>
    </>}
  </section>;
}
