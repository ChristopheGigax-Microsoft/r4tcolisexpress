import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { PublicClientApplication, InteractionRequiredAuthError, type AccountInfo } from "@azure/msal-browser";
import { parcelStateLabels, type BrowserConfiguration } from "@r4t/contracts";
import { z } from "zod";
import { browserConfigurationSchema, fetchApi, parcelSchema, senderSchema } from "./api";
import { Inspection, type InspectionSelection } from "./Inspection";
import { BaseCatalog } from "./BaseCatalog";
import { DeliveryEvidence } from "./DeliveryEvidence";
import { ReferenceManagement } from "./ReferenceManagement";
import { PrivateMedia } from "./PrivateMedia";
import { ParcelAttention } from "./ParcelAttention";
import { RunBoard } from "./RunBoard";
import { AutomaticPlanning } from "./AutomaticPlanning";
import { SystemEvents } from "./SystemEvents";
import "./style.css";

const parcelPage = z.object({
  items: z.array(parcelSchema), total: z.number(), page: z.number(), pageSize: z.number(),
});
const senderPage = z.object({
  items: z.array(senderSchema), total: z.number(), page: z.number(), pageSize: z.number(),
});

const employeeView = z.enum(["operations", "driver"]);
type EmployeeView = z.infer<typeof employeeView>;

/** Displays provider codes for diagnosis without exposing messages, URLs or token data. */
function entraFailure(label: string, cause: unknown): string {
  const parsed = z.object({
    errorCode: z.string().optional(),
    errorNo: z.string().optional(),
    errorMessage: z.string().optional(),
  }).safeParse(cause);
  const details = parsed.success ? parsed.data : undefined;
  const providerCode = details?.errorNo?.match(/^\d{4,7}$/)?.[0]
    ?? details?.errorMessage?.match(/\bAADSTS(\d{4,7})\b/)?.[1];
  const code = providerCode ? `AADSTS${providerCode}` : details?.errorCode?.match(/^[a-z][a-z_]{0,39}$/i)?.[0];
  return `${label}${code ? ` (${code})` : ""}. Aucun accès interne n’a été accordé.`;
}

function useEmployeeAccess(auth: BrowserConfiguration["auth"]) {
  const [client, setClient] = useState<PublicClientApplication | null>(null);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!auth) return;
    let active = true;
    const application = new PublicClientApplication({ auth: {
      clientId: auth.clientId,
      authority: `https://login.microsoftonline.com/${auth.tenantId}`,
      redirectUri: window.location.origin,
    }, cache: { cacheLocation: "sessionStorage" } });
    void application.initialize().then(async () => {
      try {
        const redirect = await application.handleRedirectPromise();
        if (!active) return;
        if (redirect?.account) application.setActiveAccount(redirect.account);
        setAccount(redirect?.account ?? application.getActiveAccount() ?? application.getAllAccounts()[0] ?? null);
      } catch (cause) {
        if (active) setError(entraFailure("Retour de connexion Entra en échec", cause));
      } finally {
        if (active) setClient(application);
      }
    }).catch((cause) => {
      if (active) setError(entraFailure("Initialisation de la connexion Entra impossible", cause));
    });
    return () => { active = false; };
  }, [auth]);

  async function login(view: EmployeeView) {
    if (!client || !auth || busy) return;
    setError("");
    setBusy(true);
    try {
      const returnPage = new URL(window.location.href);
      returnPage.searchParams.set("espace", view);
      await client.loginRedirect({ scopes: [auth.scope], redirectStartPage: returnPage.href });
    } catch (cause) {
      setError(entraFailure("Impossible de démarrer la connexion Entra", cause));
    } finally { setBusy(false); }
  }
  // Both employee spaces obtain the same API audience token; the API authorizes each role separately.
  const getToken = useCallback(async () => {
    if (!client || !auth || !account) throw new Error("Connexion employé requise.");
    try {
      return (await client.acquireTokenSilent({ scopes: [auth.scope], account })).accessToken;
    } catch (cause) {
      if (!(cause instanceof InteractionRequiredAuthError)) throw cause;
      return (await client.acquireTokenPopup({ scopes: [auth.scope], account })).accessToken;
    }
  }, [client, auth, account]);
  return { client, account, busy, error, login, getToken };
}

function Operations({ getToken, commandJournal }: {
  getToken: () => Promise<string>;
  commandJournal: Map<string, string>;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"parcels" | "senders">("parcels");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<z.infer<typeof parcelPage> | z.infer<typeof senderPage> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<InspectionSelection | null>(null);
  const [planningRevision, setPlanningRevision] = useState(0);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function search(targetPage: number) {
    if (busy) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError("");
    setResult(null);
    setSelected(null);
    try {
      const token = await getToken();
      request.signal.throwIfAborted();
      const parameters = new URLSearchParams({ page: String(targetPage), pageSize: "25" });
      const trimmed = query.trim();
      if (trimmed) {
        parameters.set(kind === "parcels" ? "trackingNumber" : /^\d+$/.test(trimmed) ? "id" : "name", trimmed);
      }
      const path = `/api/operations/${kind}?${parameters}`;
      const options = { token, signal: request.signal };
      const data = kind === "parcels"
        ? await fetchApi(path, parcelPage, options)
        : await fetchApi(path, senderPage, options);
      if (!request.signal.aborted) { setPage(targetPage); setResult(data); }
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "Recherche impossible.");
    } finally { if (!request.signal.aborted) setBusy(false); }
  }

  return <>
    <p className="intro">Rechercher un colis ou un expéditeur, sans masquer les cas atypiques.</p>
    <p><a className="run-link" href="#operations-run">Aller au suivi des tournées</a></p>
    <form className="card search" onSubmit={(event) => { event.preventDefault(); void search(1); }}>
        <label htmlFor="search-kind">Rechercher</label>
        <select id="search-kind" value={kind} disabled={busy}
          onChange={(event) => { setKind(event.target.value === "parcels" ? "parcels" : "senders"); setResult(null); setSelected(null); }}>
          <option value="parcels">Colis, tous états</option><option value="senders">Expéditeurs</option>
        </select>
        <label htmlFor="operations-query">{kind === "parcels" ? "UUID exact (vide : liste)" : "Nom partiel ou identifiant"}</label>
        <div className="search-row">
          <input id="operations-query" value={query} disabled={busy}
            onChange={(event) => { setQuery(event.target.value); setResult(null); setSelected(null); }} />
          <button disabled={busy}>{busy ? "Recherche…" : "Rechercher"}</button>
        </div>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    {result && <div className="card" aria-live="polite">
      <h2>{result.total} résultat(s)</h2>
      <ul className="results">{result.items.map((item) => <li key={item.id}>
        {"trackingNumber" in item
          ? <><button className="result-link" onClick={() => setSelected({ kind: "parcel", parcel: item })}>{item.trackingNumber}</button><span>{parcelStateLabels[item.state]}
            {" · "}Localisation {item.warehouseId ? `entrepôt ${item.warehouseId}`
              : item.truckId ? `camion ${item.truckId}` : "non renseignée"}</span></>
          : <><button className="result-link" onClick={() => setSelected({ kind: "sender", sender: item })}>{item.name} · #{item.id}</button><span>{item.city}, {item.country}</span></>}
      </li>)}</ul>
      <div className="pagination">
        <button disabled={busy || page <= 1} onClick={() => void search(page - 1)}>Précédent</button>
        <span>Page {page}</span>
        <button disabled={busy || page * result.pageSize >= result.total}
          onClick={() => void search(page + 1)}>Suivant</button>
      </div>
    </div>}
    {selected && <Inspection selection={selected} getToken={getToken}
      onClose={() => setSelected(null)}
      onSelectParcel={(parcel) => setSelected({ kind: "parcel", parcel })} />}
    {selected?.kind === "parcel" && <DeliveryEvidence trackingNumber={selected.parcel.trackingNumber}
      getToken={getToken} />}
    <SystemEvents getToken={getToken} />
    <ParcelAttention getToken={getToken} onSelect={(parcel) => setSelected({ kind: "parcel", parcel })} />
    <AutomaticPlanning getToken={getToken} commandJournal={commandJournal}
      onCommitted={() => setPlanningRevision((value) => value + 1)} />
    <BaseCatalog key={`catalog-${planningRevision}`} getToken={getToken} />
    <RunBoard key={`run-${planningRevision}`} scope="operations" getToken={getToken} commandJournal={commandJournal} />
    <ReferenceManagement getToken={getToken} />
    <div className="card"><PrivateMedia getToken={getToken} /></div>
  </>;
}

/** Provides two separately authorized employee spaces. Public APIs remain independent. */
export function App() {
  const [view, setView] = useState<EmployeeView>(() => {
    const restored = employeeView.safeParse(new URLSearchParams(window.location.search).get("espace"));
    return restored.success ? restored.data : "operations";
  });
  const [configuration, setConfiguration] = useState<BrowserConfiguration | null>(null);
  const [error, setError] = useState("");
  const employee = useEmployeeAccess(configuration?.auth ?? null);
  const employeeId = employee.account?.homeAccountId;
  const commandJournal = useMemo(() => new Map<string, string>(), [employeeId]);
  const content = useRef<HTMLElement>(null);
  const changedView = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetchApi("/api/config", browserConfigurationSchema, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setConfiguration(data); }).catch(() => {
        if (!controller.signal.aborted) setError("Configuration serveur indisponible. Accès interne fermé.");
      });
    return () => controller.abort();
  }, []);
  useEffect(() => { if (changedView.current) content.current?.focus(); }, [view]);

  function show(next: typeof view) {
    if (next === view) return;
    changedView.current = true;
    setView(next);
  }

  return <>
    <a className="skip" href="#content">Aller au contenu</a>
    <header><a className="brand" href="/">R4T <span>COLIS EXPRESS</span></a>
      <nav aria-label="Navigation principale">
        <button className="nav-button" aria-pressed={view === "operations"}
          onClick={() => show("operations")}>Exploitation</button>
        <button className="nav-button" aria-pressed={view === "driver"}
          onClick={() => show("driver")}>Chauffeur</button>
      </nav>
    </header>
    <main id="content" ref={content} tabIndex={-1}>
      {error && <p className="error" role="alert">{error}</p>}
      <section aria-labelledby="employee-title">
        <p className="eyebrow">Espace interne</p>
        <h1 id="employee-title">{view === "operations" ? "Exploitation" : "Chauffeur"}</h1>
        {!configuration && !error ? <p role="status">Chargement de la configuration…</p>
          : !configuration?.auth ? <p className="notice" role="status">Accès interne fermé : une connexion employé
            autorisée est requise.</p>
          : !employee.account ? <>
            <button disabled={!employee.client || employee.busy} onClick={() => void employee.login(view)}>
              {employee.busy ? "Connexion en cours…" : "Se connecter avec Microsoft Entra"}
            </button>
            {!employee.client && !employee.error && <p role="status">Initialisation de la connexion Entra…</p>}
            {employee.error && <p role="alert" className="error">{employee.error}</p>}
          </> : view === "operations"
            ? <Operations key={employeeId} getToken={employee.getToken} commandJournal={commandJournal} />
            : <RunBoard key={employeeId} scope="driver" getToken={employee.getToken} commandJournal={commandJournal} />}
      </section>
    </main>
    <footer>R4T Colis Express · Cockpit opérationnel</footer>
  </>;
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<React.StrictMode><App /></React.StrictMode>);
