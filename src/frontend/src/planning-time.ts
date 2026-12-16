import { z } from "zod";

const localMinute = z.iso.datetime({ local: true, precision: -1 });
const parisClock = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", timeZoneName: "longOffset" });
const dayMs = 86_400_000;

function parisOffsetMs(timestamp: number): number {
  const offset = parisClock.formatToParts(timestamp).find(({ type }) => type === "timeZoneName")?.value;
  if (offset === "GMT") return 0;
  const match = offset?.match(/^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) throw new Error("Impossible de déterminer le fuseau horaire de Paris.");
  return (match[1] === "-" ? -1 : 1) * 1_000 *
    (Number(match[2]) * 3_600 + Number(match[3]) * 60 + Number(match[4] ?? "0"));
}

/** Converts Paris wall-clock minutes to UTC; skipped and repeated times require another selection. */
export function plannedInstant(value: string, label: string): string {
  if (value.length !== 16 || !localMinute.safeParse(value).success) {
    throw new Error(`${label} : choisissez une date et une heure valides.`);
  }
  const wallTime = Date.parse(`${value}:00Z`);
  const offsets = new Set([parisOffsetMs(wallTime - dayMs), parisOffsetMs(wallTime + dayMs)]);
  const matches = [...offsets].filter((offset) => parisOffsetMs(wallTime - offset) === offset);
  const [offset] = matches;
  if (matches.length !== 1 || offset === undefined) {
    const reason = matches.length > 1 ? "se produit deux fois" : "n’existe pas";
    throw new Error(`${label} : cette heure ${reason} à Paris lors du changement d’heure. Choisissez une autre heure.`);
  }
  const instant = new Date(wallTime - offset);
  if (instant.getUTCFullYear() < 1 || instant.getUTCFullYear() > 9999) {
    throw new Error(`${label} : choisissez une date valide.`);
  }
  return instant.toISOString();
}
