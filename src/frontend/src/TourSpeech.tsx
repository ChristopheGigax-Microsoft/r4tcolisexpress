import { useEffect, useRef, useState } from "react";
import type { RunTour } from "./api";

const noLocalVoice = "Synthèse vocale indisponible : aucune voix française locale disponible. Les adresses ne sont pas envoyées à une voix distante. Le chargement des voix peut prendre quelques instants.";
const speechError = "Erreur de synthèse vocale. Lecture interrompue ; vous pouvez réessayer.";

/** Reads only route addresses and parcel counts on request, using a local French voice.
 * Any tour data change replaces the reader and cancels its pending speech.
 */
export function TourSpeech({ tour }: { tour: RunTour }) {
  return <TourReader key={JSON.stringify(tour)} tour={tour} />;
}

function TourReader({ tour }: { tour: RunTour }) {
  const synthesis = typeof window !== "undefined" && typeof window.SpeechSynthesisUtterance === "function"
    ? window.speechSynthesis : undefined;
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [status, setStatus] = useState("Prêt à écouter la tournée.");
  const [reading, setReading] = useState(false);
  const active = useRef<SpeechSynthesisUtterance | null>(null);
  const remaining = [...tour.stops].sort((a, b) => a.order - b.order).filter((stop) => !stop.closedAt);

  useEffect(() => {
    if (!synthesis) return;
    const engine = synthesis;

    function cancel() {
      if (!active.current) return;
      active.current = null;
      engine.cancel();
    }

    function updateVoices() {
      try {
        const voices = engine.getVoices().filter((item) =>
          item.localService === true && /^fr(?:[-_]|$)/i.test(item.lang));
        setVoice(voices.find((item) => /^fr[-_]FR$/i.test(item.lang)) ?? voices[0] ?? null);
      } catch {
        setVoice(null);
      }
    }

    function leavePage() {
      cancel();
      setReading(false);
      setStatus("Lecture arrêtée.");
    }

    engine.addEventListener("voiceschanged", updateVoices);
    window.addEventListener("pagehide", leavePage);
    updateVoices();
    return () => {
      engine.removeEventListener("voiceschanged", updateVoices);
      window.removeEventListener("pagehide", leavePage);
      cancel();
    };
  }, [synthesis]);

  function stop() {
    if (!synthesis || !active.current) return;
    active.current = null;
    synthesis.cancel();
    setReading(false);
    setStatus("Lecture arrêtée.");
  }

  function listen() {
    if (!synthesis || !voice || active.current) return;
    try {
      // Recheck local provenance at the explicit click, never fall back to the default voice.
      const currentVoice = synthesis.getVoices().find((item) =>
        item.voiceURI === voice.voiceURI && item.lang === voice.lang && item.localService === true);
      if (!currentVoice) { setVoice(null); return; }
      const visits = remaining.map((visit) => {
        const count = tour.parcels.filter((parcel) =>
          parcel.deliveryStopId === visit.id || parcel.collectionStopId === visit.id).length;
        return `Visite ${visit.order}. ${visit.type === "Entrepot" ? "Entrepôt" : visit.type}. ${visit.address}, ${visit.city}. ${count} colis.`;
      });
      const utterance = new SpeechSynthesisUtterance([
        `Votre tournée comprend ${remaining.length} visite${remaining.length === 1 ? "" : "s"} restante${remaining.length === 1 ? "" : "s"} et ${tour.parcels.length} colis affecté${tour.parcels.length === 1 ? "" : "s"}.`,
        ...visits,
      ].join(" "));
      utterance.lang = "fr-FR";
      utterance.voice = currentVoice;
      utterance.onend = () => {
        if (active.current !== utterance) return;
        active.current = null;
        setReading(false);
        setStatus("Lecture terminée.");
      };
      utterance.onerror = () => {
        if (active.current !== utterance) return;
        active.current = null;
        synthesis.cancel();
        setReading(false);
        setStatus(speechError);
      };
      active.current = utterance;
      setReading(true);
      setStatus("Lecture de la tournée en cours…");
      synthesis.speak(utterance);
    } catch {
      if (active.current) {
        active.current = null;
        synthesis.cancel();
      }
      setReading(false);
      setStatus(speechError);
    }
  }

  return <div className="notice">
    <h4>Écouter la tournée</h4>
    <p className="muted">Lecture des visites non clôturées, dans l’ordre, avec adresses et nombre de colis.
      {" "}Voix locale uniquement, sans nom ni téléphone du destinataire.</p>
    <div className="run-buttons">
      <button type="button" disabled={!synthesis || !voice || reading} onClick={listen}>Écouter ma tournée</button>
      <button type="button" disabled={!reading} onClick={stop}>Arrêter la lecture</button>
    </div>
    <p role="status">{!synthesis ? "Synthèse vocale indisponible dans ce navigateur."
      : !voice ? noLocalVoice : status}</p>
  </div>;
}
