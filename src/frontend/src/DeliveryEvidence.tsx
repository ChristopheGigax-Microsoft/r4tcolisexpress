import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { fetchApi } from "./api";

const schema = z.object({
  trackingNumber: z.uuid(), state: z.string(), checkedAt: z.iso.datetime(),
  warnings: z.array(z.string()), attempts: z.array(z.object({
    id: z.number(), tourId: z.number().nullable(), recordedAt: z.iso.datetime().nullable(),
    result: z.string().nullable(), proof: z.object({
      id: z.number(), recordedAt: z.iso.datetime().nullable(), recipientName: z.string().nullable(),
      hasPhotoReference: z.boolean(),
    }).nullable(),
  })),
});

function ProofPreview({ id, getToken }: { id: number; getToken: () => Promise<string> }) {
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const objectUrl = useRef("");
  useEffect(() => () => {
    active.current?.abort();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, []);
  async function show() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      const token = await getToken();
      if (controller.signal.aborted) return;
      const response = await fetch(`/api/operations/media/proofs/${id}`, {
        headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, cache: "no-store",
      });
      if (response.status === 403) throw new Error("Habilitation de lecture des photos requise.");
      if (!response.ok) throw new Error(`Photo privée indisponible (HTTP ${response.status}).`);
      if (response.headers.get("content-type")?.split(";")[0] !== "image/jpeg") {
        throw new Error("Format de réponse photo invalide.");
      }
      const blob = await response.blob();
      if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error("Taille de la photo invalide.");
      if (controller.signal.aborted) return;
      objectUrl.current = URL.createObjectURL(blob);
      setImage(objectUrl.current);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Photo indisponible.");
    } finally {
      if (!controller.signal.aborted) { active.current = null; setBusy(false); }
    }
  }
  return <div>
    {!image && <button disabled={busy} onClick={() => void show()}>
      {busy ? "Lecture privée…" : `Consulter la photo de la preuve #${id}`}</button>}
    {error && <p className="error" role="alert">{error}</p>}
    {image && <>
      <img src={image} alt={`Photo privée de la preuve de livraison ${id}`}
        style={{ maxWidth: "100%", maxHeight: "24rem" }} />
      <button onClick={() => {
        URL.revokeObjectURL(objectUrl.current); objectUrl.current = ""; setImage("");
      }}>Masquer la photo</button>
    </>}
  </div>;
}

/** Internal facts and anomalies only; never infers delivered state from an uploaded photo or a depot. */
export function DeliveryEvidence({ trackingNumber, getToken }: {
  trackingNumber: string; getToken: () => Promise<string>;
}) {
  const [data, setData] = useState<z.infer<typeof schema> | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    void (async () => {
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        const result = await fetchApi(`/api/operations/parcels/${trackingNumber}/delivery-evidence`,
          schema, { token, signal: controller.signal });
        if (!controller.signal.aborted) setData(result);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Lecture indisponible.");
      }
    })();
    return () => controller.abort();
  }, [trackingNumber, getToken, reload]);
  return <section className="card" aria-label="Tentatives et preuves liées">
    <h2>Tentatives et preuves liées</h2>
    <p>Un dépôt logistique n’est pas une livraison au destinataire. Une absence ou un refus n’est pas un état colis.</p>
    <button onClick={() => setReload((value) => value + 1)}>Actualiser les tentatives</button>
    {error && <p className="error" role="alert">{error}</p>}
    {!data && !error && <p role="status">Lecture SQL…</p>}
    {data && <>
      {data.warnings.map((warning) => <p className="notice" key={warning}>{warning}</p>)}
      {data.attempts.length === 0 && <p>Aucune tentative enregistrée.</p>}
      <ul className="results">{data.attempts.map((attempt) => <li key={attempt.id}>
        <strong>Tentative #{attempt.id} : {attempt.result ?? "Résultat non renseigné"}</strong>
        <span>Tournée #{attempt.tourId} · {attempt.recordedAt
          ? new Date(attempt.recordedAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : "Date indisponible"}</span>
        <span>{attempt.proof ? `Preuve liée #${attempt.proof.id} · ${attempt.proof.recipientName ?? "Nom non renseigné"}`
          : "Aucune preuve liée."}</span>
        {attempt.proof && <span>{attempt.proof.hasPhotoReference
          ? "Référence photo présente ; accès privé distinct requis." : "Aucune référence photo."}</span>}
        {attempt.proof?.hasPhotoReference && <ProofPreview key={attempt.proof.id} id={attempt.proof.id} getToken={getToken} />}
      </li>)}</ul>
    </>}
  </section>;
}
