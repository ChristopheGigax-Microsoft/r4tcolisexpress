import { useEffect, useState } from "react";
import type { PublicTracking } from "@r4t/contracts";
import { trackingSchema } from "./api";

/** Receives public snapshots only; stale data remains visibly stale until a new SQL snapshot arrives. */
export function PublicLive({ trackingNumber, onSnapshot }: {
  trackingNumber: string;
  onSnapshot: (snapshot: PublicTracking) => void;
}) {
  const [message, setMessage] = useState("Connexion à l’actualisation SQL…");
  useEffect(() => {
    let active = true;
    let stale: ReturnType<typeof setTimeout>;
    if (typeof EventSource === "undefined") {
      setMessage("Actualisation automatique indisponible. Relancez la recherche pour actualiser.");
      return;
    }
    const connection = new EventSource(`/api/public/parcels/${encodeURIComponent(trackingNumber)}/events`);
    const armStale = () => {
      clearTimeout(stale);
      stale = setTimeout(() => {
        if (active) setMessage("Actualisation interrompue : l’information affichée peut être périmée.");
      }, 8000);
    };
    armStale();
    connection.addEventListener("snapshot", (event) => {
      if (!active) return;
      try {
        const snapshot = trackingSchema.parse(JSON.parse(event.data));
        if (snapshot.trackingNumber.toLowerCase() !== trackingNumber.toLowerCase()) {
          throw new Error("Unexpected resource.");
        }
        onSnapshot(snapshot);
        setMessage("Actualisation SQL active. Snapshots périodiques, pas journal d’événements.");
        armStale();
      } catch {
        connection.close();
        clearTimeout(stale);
        setMessage("Actualisation invalide. Relancez la recherche ; les données ne sont pas confirmées.");
      }
    });
    const unavailable = () => {
      if (active) setMessage("Actualisation interrompue : données potentiellement périmées, reconnexion en cours.");
    };
    connection.addEventListener("unavailable", unavailable);
    connection.onerror = () => {
      if (active && connection.readyState === EventSource.CLOSED) {
        setMessage("Actualisation indisponible. Relancez la recherche ; l’information peut être périmée.");
      } else unavailable();
    };
    return () => { active = false; clearTimeout(stale); connection.close(); };
  }, [trackingNumber, onSnapshot]);
  return <p role="status" className="muted">{message}</p>;
}
