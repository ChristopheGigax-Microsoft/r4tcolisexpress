import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { ApiRequestError, fetchApi } from "./api";

const text = (length: number) => z.string().min(1).max(length);
const sqlId = z.number().int().positive().max(2_147_483_647);
const identity = { id: sqlId, version: z.string().regex(/^[A-F0-9]{64}$/) };
const address = { name: text(200), address: text(255), postalCode: text(20),
  city: text(100), country: text(100) };
const bodies = {
  senders: z.object({ ...address, phone: text(30).nullable(), email: text(254).nullable() }).strict(),
  warehouses: z.object(address).strict(),
  trucks: z.object({ registration: text(30), name: text(100).nullable(), warehouseId: sqlId.nullable() }).strict(),
  drivers: z.object({ lastName: text(100), firstName: text(100), phone: text(30),
    email: text(254).nullable(), active: z.boolean() }).strict(),
};
const resourceSchema = z.discriminatedUnion("kind", [
  bodies.senders.extend({ kind: z.literal("senders"), ...identity }).strict(),
  bodies.warehouses.extend({ kind: z.literal("warehouses"), ...identity }).strict(),
  bodies.trucks.extend({ kind: z.literal("trucks"), ...identity }).strict(),
  bodies.drivers.extend({ kind: z.literal("drivers"), ...identity }).strict(),
]);
type Resource = z.infer<typeof resourceSchema>;
type Kind = Resource["kind"];
interface Field { name: string; label: string; max?: number; nullable?: boolean; numeric?: boolean }
const addressFields: Field[] = [
  { name: "name", label: "Nom", max: 200 }, { name: "address", label: "Adresse", max: 255 },
  { name: "postalCode", label: "Code postal", max: 20 }, { name: "city", label: "Ville", max: 100 },
  { name: "country", label: "Pays", max: 100 },
];
const fields: Record<Kind, Field[]> = {
  senders: [...addressFields, { name: "phone", label: "Téléphone", max: 30, nullable: true },
    { name: "email", label: "Courriel", max: 254, nullable: true }],
  warehouses: addressFields,
  trucks: [{ name: "registration", label: "Immatriculation", max: 30 },
    { name: "name", label: "Nom", max: 100, nullable: true },
    { name: "warehouseId", label: "Identifiant de l’entrepôt", nullable: true, numeric: true }],
  drivers: [{ name: "lastName", label: "Nom", max: 100 },
    { name: "firstName", label: "Prénom", max: 100 }, { name: "phone", label: "Téléphone", max: 30 },
    { name: "email", label: "Courriel", max: 254, nullable: true }],
};

function formValues(resource: Resource): Record<string, string> {
  return Object.fromEntries(Object.entries(resource).map(([name, value]) => [name, value === null ? "" : String(value)]));
}

/** Standalone existing-record editor. Every uncertain write requires a fresh authenticated
 * read; selection changes immediately discard private data and invalidate pending responses.
 */
export function ReferenceManagement({ getToken }: { getToken: () => Promise<string> }) {
  const [kind, setKind] = useState<Kind>("senders");
  const [id, setId] = useState("");
  const [resource, setResource] = useState<Resource | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const flight = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const confirmed = useRef<Resource | null>(null);
  useEffect(() => () => { generation.current++; flight.current?.abort(); }, []);

  function invalidate() {
    generation.current++;
    flight.current?.abort();
    flight.current = null;
    confirmed.current = null;
    setResource(null);
    setValues({});
    setBusy(false);
    setError("");
    setMessage("");
  }

  async function run(write: boolean) {
    if (flight.current) return;
    const current = confirmed.current;
    if (write && !current) return;
    const parsedId = /^[1-9]\d*$/.test(id) ? sqlId.safeParse(Number(id)) : null;
    if (!parsedId?.success) { invalidate(); setError("Saisissez un identifiant numérique positif."); return; }
    let body: unknown;
    if (write) {
      const raw: Record<string, string | number | boolean | null> = {};
      for (const field of fields[kind]) {
        const value = values[field.name] ?? "";
        raw[field.name] = field.nullable && value === "" ? null : field.numeric ? Number(value) : value;
      }
      if (kind === "drivers") raw.active = values.active === "true";
      const parsed = bodies[kind].safeParse(raw);
      if (!parsed.success) { setError("Vérifiez les champs de la fiche."); return; }
      body = parsed.data;
    } else {
      confirmed.current = null;
      setResource(null);
      setValues({});
    }
    const controller = new AbortController();
    const revision = generation.current;
    flight.current = controller;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const token = await getToken();
      if (controller.signal.aborted || revision !== generation.current) return;
      const result = await fetchApi(`/api/operations/management/${kind}/${parsedId.data}`, resourceSchema,
        { token, signal: controller.signal,
          ...(write && current ? { method: "PUT", json: body, version: current.version } : {}) });
      if (controller.signal.aborted || revision !== generation.current) return;
      if (result.kind !== kind || result.id !== parsedId.data) throw new Error("Unexpected resource.");
      confirmed.current = result;
      setResource(result);
      setValues(formValues(result));
      if (write) setMessage("Modification confirmée par le serveur.");
    } catch (cause) {
      if (!controller.signal.aborted && revision === generation.current) {
        if (write && cause instanceof ApiRequestError && cause.status === 409 &&
            ["RESOURCE_BUSY", "WAREHOUSE_MISSING"].includes(cause.code)) {
          setError(cause.message);
          return;
        }
        confirmed.current = null;
        setResource(null);
        setValues({});
        setError(write ? cause instanceof ApiRequestError && cause.status >= 400 && cause.status < 500
          ? cause.message : "Modification non confirmée. Relisez la fiche avant de réessayer."
          : "Lecture impossible. Aucune fiche disponible. Réessayez la lecture.");
      }
    } finally {
      if (revision === generation.current && flight.current === controller) {
        flight.current = null;
        setBusy(false);
      }
    }
  }

  function submit(event: FormEvent) { event.preventDefault(); void run(true); }
  const disabled = !resource || busy;
  return <section aria-label="Gestion des référentiels" aria-busy={busy}>
    <h2>Modifier une fiche existante</h2>
    <p>Aucune création ni suppression. Relisez la fiche avant toute modification.</p>
    <label htmlFor="reference-kind">Type de fiche</label>
    <select id="reference-kind" value={kind} onChange={(event) => {
      const next = z.enum(["senders", "warehouses", "trucks", "drivers"]).parse(event.target.value);
      invalidate(); setKind(next);
    }}>
      <option value="senders">Expéditeurs</option><option value="warehouses">Entrepôts</option>
      <option value="trucks">Camions</option><option value="drivers">Chauffeurs</option>
    </select>
    <label htmlFor="reference-id">Identifiant de la fiche</label>
    <input id="reference-id" type="number" min="1" max="2147483647" step="1" value={id}
      onChange={(event) => { invalidate(); setId(event.target.value); }} />
    <button type="button" disabled={busy || !id} onClick={() => void run(false)}>Lire la fiche</button>
    <form aria-label="Modification du référentiel" onSubmit={submit}>
      <fieldset disabled={disabled}>
        <legend>Champs de la fiche</legend>
        {fields[kind].map((field) => <label key={field.name} htmlFor={`reference-${field.name}`}>
          {field.label}{field.nullable ? " (facultatif)" : ""}
          <input id={`reference-${field.name}`} type={field.numeric ? "number" : "text"}
            min={field.numeric ? 1 : undefined} max={field.numeric ? 2_147_483_647 : undefined}
            step={field.numeric ? 1 : undefined} maxLength={field.max} required={!field.nullable}
            value={values[field.name] ?? ""} onChange={(event) => {
              setMessage(""); setValues((old) => ({ ...old, [field.name]: event.target.value }));
            }} />
        </label>)}
        {kind === "drivers" && <label htmlFor="reference-active">Actif
          <input id="reference-active" type="checkbox" checked={values.active === "true"}
            onChange={(event) => { setMessage(""); setValues((old) => ({ ...old, active: String(event.target.checked) })); }} />
        </label>}
        <button type="submit" disabled={disabled}>Confirmer la modification</button>
      </fieldset>
    </form>
    {busy && <p role="status">Attente de la confirmation serveur…</p>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
