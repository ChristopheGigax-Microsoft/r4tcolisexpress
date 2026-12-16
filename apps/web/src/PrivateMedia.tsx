import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { z } from "zod";

const stagedSchema = z.object({
  id: z.uuid(), reference: z.string().regex(/^private-media:v1:/), ticket: z.string().min(1).max(2048),
  trackingNumber: z.uuid(), expiresAt: z.iso.datetime(), outcome: z.literal("staged"),
});
const maxBytes = 5 * 1024 * 1024;

interface PrivateMediaProps {
  /** Must reject expired/logged-out sessions. Unmount this panel when the employee logs out. */
  getToken: () => Promise<string>;
}

/**
 * Stages a photo, never a proof or a delivery. Tickets remain in memory and travel only in headers.
 * Selection/session changes cancel previews and revoke object URLs; retained server orphans are not deleted.
 */
export function PrivateMedia({ getToken }: PrivateMediaProps) {
  const prefix = useId();
  const [trackingNumber, setTrackingNumber] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [preview, setPreview] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const active = useRef<AbortController | null>(null);
  const objectUrl = useRef("");

  function clear() {
    active.current?.abort();
    active.current = null;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = "";
    setPreview("");
    setConfirmation("");
    setError("");
    setBusy(false);
    setUncertain(false);
  }

  useEffect(() => {
    clear();
    return () => {
      active.current?.abort();
      active.current = null;
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = "";
    };
  }, [getToken]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || uncertain || confirmation) return;
    clear();
    if (!z.uuid().safeParse(trackingNumber).success || !file) {
      setError("Indiquez le numéro de suivi UUID et sélectionnez une photo.");
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || !file.size || file.size > maxBytes) {
      setError("Sélectionnez une photo JPEG, PNG ou WebP de 5 Mio maximum.");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    let staged = false;
    try {
      const token = await getToken();
      if (controller.signal.aborted) return;
      const uploaded = await fetch(`/api/operations/media/parcels/${encodeURIComponent(trackingNumber)}`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": file.type },
        body: file, signal: controller.signal, credentials: "same-origin", cache: "no-store",
      });
      if (!uploaded.ok) throw new Error(`Dépôt refusé ou indisponible (HTTP ${uploaded.status}).`);
      const result = stagedSchema.parse(await uploaded.json());
      if (result.trackingNumber.toLowerCase() !== trackingNumber.toLowerCase()) {
        throw new Error("Confirmation incohérente.");
      }
      if (controller.signal.aborted) return;
      staged = true;
      setConfirmation(`Dépôt privé confirmé. Aperçu autorisé jusqu’au ${new Date(result.expiresAt).toLocaleString("fr-FR")}.`);
      const previewToken = await getToken();
      if (controller.signal.aborted) return;
      const image = await fetch(`/api/operations/media/drafts/${encodeURIComponent(result.id)}`, {
        headers: { Authorization: `Bearer ${previewToken}`, "X-Media-Ticket": result.ticket },
        signal: controller.signal, credentials: "same-origin", cache: "no-store",
      });
      if (!image.ok) throw new Error(`Aperçu privé indisponible (HTTP ${image.status}).`);
      if (image.headers.get("content-type")?.split(";")[0] !== "image/jpeg") {
        throw new Error("Aperçu privé invalide.");
      }
      const blob = await image.blob();
      if (blob.size > maxBytes || !blob.size) throw new Error("Taille de l’aperçu invalide.");
      if (controller.signal.aborted) return;
      objectUrl.current = URL.createObjectURL(blob);
      setPreview(objectUrl.current);
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (!staged) setUncertain(true);
        setError(`${cause instanceof Error ? cause.message : "Réponse indisponible."}
          ${staged ? "Le fichier est déjà déposé. Ne le déposez pas à nouveau."
            : "Aucune livraison confirmée. Un fichier privé peut être conservé ; aucune relance automatique."}`);
      }
    } finally {
      if (!controller.signal.aborted) { active.current = null; setBusy(false); }
    }
  }

  return <section aria-labelledby={`${prefix}-title`}>
    <h3 id={`${prefix}-title`}>Photo privée du colis</h3>
    <p>dépôt privé, pas une preuve de livraison</p>
    <p>Aucun changement du colis. L’expiration ferme l’accès temporaire, mais ne supprime pas le fichier.
      La validation de livraison et le nettoyage coordonné restent indisponibles.</p>
    <form aria-label="Déposer une photo privée" aria-busy={busy} onSubmit={(event) => void submit(event)}>
      <label htmlFor={`${prefix}-tracking`}>Numéro de suivi UUID</label>
      <input id={`${prefix}-tracking`} required maxLength={36} value={trackingNumber}
        onChange={(event) => { clear(); setTrackingNumber(event.target.value.trim()); }} />
      <label htmlFor={`${prefix}-file`}>Photo JPEG, PNG ou WebP (5 Mio maximum)</label>
      <input id={`${prefix}-file`} type="file" accept="image/jpeg,image/png,image/webp" capture="environment"
        required onChange={(event) => { clear(); setFile(event.target.files?.[0] ?? null); }} />
      <button disabled={busy || uncertain || !!confirmation}>{busy ? "Dépôt et aperçu en cours…" : "Déposer en privé"}</button>
    </form>
    {confirmation && <p role="status">{confirmation}</p>}
    {error && <p role="alert">{error}</p>}
    {preview && <img src={preview} alt="Aperçu privé de la photo déposée, sans valeur de preuve de livraison"
      style={{ maxWidth: "100%", maxHeight: "24rem" }} />}
  </section>;
}
