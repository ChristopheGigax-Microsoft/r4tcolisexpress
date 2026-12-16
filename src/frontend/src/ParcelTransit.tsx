import { useEffect, useRef, useState, type FormEvent } from "react";
import type { VersionedParcel } from "@r4t/contracts";
import { fetchApi, versionedParcelSchema } from "./api";

interface ParcelTransitProps {
  parcel: VersionedParcel;
  getToken: () => Promise<string>;
  /** Called only after the server confirms the transaction; caller refreshes state and history. */
  onCommitted: () => void;
}

/** No automatic retry: after a conflict or lost response, the user must reread the parcel. */
export function ParcelTransit({ parcel, getToken, onCommitted }: ParcelTransitProps) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || uncertain) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    setError("");
    try {
      const token = await getToken();
      if (controller.signal.aborted) return;
      await fetchApi(`/api/operations/parcels/${encodeURIComponent(parcel.trackingNumber)}/transit`,
        versionedParcelSchema, { token, method: "PUT", json: { reason: reason.trim() },
          version: parcel.version, signal: controller.signal });
      if (!controller.signal.aborted) onCommitted();
    } catch (cause) {
      if (!controller.signal.aborted) {
        setUncertain(true);
        setError(`Action non confirmée. Relisez la fiche avant de réessayer. ${
          cause instanceof Error ? cause.message : "Réponse indisponible."}`);
      }
    } finally {
      if (!controller.signal.aborted) { setBusy(false); inFlight.current = null; }
    }
  }

  if (!["Enregistre", "EnLivraison", "Perdu"].includes(parcel.state)) return null;
  return <form className="search" aria-label="Passage en transit" aria-busy={busy}
    onSubmit={(event) => void submit(event)}>
    <h3>Enregistrer le passage en transit</h3>
    <p>La localisation actuelle est conservée. Cette action ne confirme ni chargement ni livraison.</p>
    {parcel.state === "Perdu" && <p className="notice">
      Confirmez d’abord que la recherche justifie une reprise en transit. Aucun retour automatique.</p>}
    <label htmlFor="transit-reason">Motif de l’opération</label>
    <input id="transit-reason" value={reason} minLength={5} maxLength={200} required
      disabled={busy || uncertain} onChange={(event) => setReason(event.target.value)} />
    <button disabled={busy || uncertain || reason.trim().length < 5}>
      {busy ? "Confirmation serveur…" : "Confirmer le passage en transit"}
    </button>
    {error && <p className="error" role="alert">{error}</p>}
  </form>;
}
