// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./main";
import { RunBoard } from "./RunBoard";
import type { RunTour } from "./api";

const authMock = vi.hoisted(() => ({
  loginRedirect: vi.fn(),
  handleRedirectPromise: vi.fn(),
}));

vi.mock("@azure/msal-browser", () => ({
  InteractionRequiredAuthError: Error,
  PublicClientApplication: class {
    initialize = async () => {};
    handleRedirectPromise = authMock.handleRedirectPromise;
    getActiveAccount = () => null;
    getAllAccounts = () => [];
    loginRedirect = authMock.loginRedirect;
    setActiveAccount = () => {};
    acquireTokenSilent = async () => ({ accessToken: "test-token" });
  },
}));

const getToken = async () => "test-token";
const trackingNumber = "2a747a07-3aaa-4b5b-8d9a-a5bbd3408632";
const depositId = "5353f590-2eb8-4828-aeef-78fdcfd21671";
const stamp = "2026-12-15T10:00:00.000Z";
const summary = { id: 8, truckId: 5, driverId: 4, state: "Planifiee", revision: "9007199254740993" };
const delivery = { id: 30, order: 2, type: "Livraison", city: "Lille", address: "Adresse privée",
  arrivedAt: null, closedAt: null };
const collection = { id: 20, order: 1, type: "Collecte", city: "Roubaix", address: "Point privé",
  arrivedAt: null, closedAt: null };
const parcel = { trackingNumber, deliveryStopId: 30, collectionStopId: null, charged: true, unloaded: false,
  state: "EnLivraison", outcome: null };
const plannedTour: RunTour = { ...summary, stops: [delivery, collection], parcels: [], incidents: [] };
const visitingTour: RunTour = { ...summary, state: "EnCours", stops: [{ ...delivery, arrivedAt: stamp }],
  parcels: [parcel], incidents: [] };
const response = (data: unknown, status = 200) => Response.json(data, { status });
const getButton = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  authMock.loginRedirect.mockReset();
  authMock.handleRedirectPromise.mockReset();
  window.history.replaceState(null, "", "/");
});

async function openTour(id = 8) {
  const select = await screen.findByLabelText("Tournée à ouvrir");
  fireEvent.change(select, { target: { value: String(id) } });
}

describe("Exploitation", () => {
  it.each([
    { fictive: true, source: "Profil fictif autorisé pour la démonstration", label: "Seuils de contrôle du chargement",
      detail: "Capacité du véhicule non vérifiée." },
    { fictive: false, source: "Fiche constructeur", label: "Capacité déclarée", detail: "Source : Fiche constructeur" },
  ])("labels loading limits appropriately when fictive=$fictive", async ({ fictive, source, label, detail }) => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => {
      if (path === "/api/operations/run/tours") return response({ items: [summary] });
      if (path === "/api/operations/run/tours/8") return response({ ...plannedTour,
        capacity: { maxWeightG: 80_000, maxVolumeCm3: 500_000, fictive, source } });
      throw new Error(`Unexpected ${path}`);
    }));
    render(<RunBoard scope="operations" getToken={getToken} commandJournal={new Map()} />);
    await openTour();
    const capacity = await screen.findByText(new RegExp(label));
    expect(capacity.textContent).toContain("80 kg · 500 L");
    expect(capacity.textContent).toContain(detail);
    expect(capacity.textContent).not.toMatch(/fictif|démonstration/i);
  });

  it("locks changed and duplicate assignments, and only replays the original JSON after an uncertain result", async () => {
    let fail!: (cause: Error) => void;
    let tour = plannedTour;
    const source = { ...summary, id: 9, revision: "9007199254740991" };
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/operations/run/tours") return response({ items: [summary, source] });
      if (path === "/api/operations/run/tours/8") return response(tour);
      if (path !== "/api/operations/run/tours/8/commands") throw new Error(`Unexpected ${path}`);
      if (tour === plannedTour && !fail) return new Promise<Response>((_, reject) => { fail = reject; });
      expect(init?.headers).toMatchObject({ Authorization: "Bearer test-token", "Content-Type": "application/json" });
      tour = { ...plannedTour, revision: "9007199254740994", parcels: [{ ...parcel, charged: false }] };
      return response({ revision: tour.revision });
    });
    vi.stubGlobal("fetch", fetch);
    const journal = new Map<string, string>();
    const view = render(<RunBoard scope="operations" getToken={getToken} commandJournal={journal} />);
    await openTour();
    const form = await screen.findByRole("form", { name: "Affecter un colis" });
    fireEvent.change(screen.getByLabelText("Numéro de suivi UUID"), { target: { value: trackingNumber } });
    fireEvent.change(screen.getByLabelText("Étape de livraison"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText(/Tournée d’origine/), { target: { value: "9" } });
    fireEvent.submit(form);
    fireEvent.submit(form);
    const commands = () => fetch.mock.calls.filter(([path]) => path.endsWith("/commands"));
    await waitFor(() => expect(commands()).toHaveLength(1));
    const body = commands()[0]?.[1]?.body as string;
    expect(JSON.parse(body)).toEqual({ key: expect.stringMatching(/^[a-f0-9-]{36}$/),
      revision: summary.revision, kind: "assign", trackingNumber, deliveryStopId: 30,
      source: { tourId: source.id, revision: source.revision } });
    expect(screen.getByLabelText("Tournée à ouvrir", { selector: "select:disabled" })).toBeTruthy();
    expect(screen.queryByText("Action confirmée par le serveur.")).toBeNull();
    fail(new Error("network reset"));
    expect((await screen.findByRole("alert")).textContent).toContain("Résultat non confirmé");
    fireEvent.submit(form);
    expect(commands()).toHaveLength(1);

    view.unmount();
    render(<RunBoard scope="operations" getToken={getToken} commandJournal={journal} />);
    await openTour();
    fireEvent.click(await screen.findByRole("button", { name: "Renvoyer la même commande" }));
    expect(await screen.findByText("Action confirmée par le serveur.")).toBeTruthy();
    expect(commands()).toHaveLength(2);
    expect(commands()[1]?.[1]?.body).toBe(body);
    expect(await screen.findByText("En cours de livraison · Non chargé")).toBeTruthy();
  });

  it("cancels a stale detail and reorders only still-unvisited stops", async () => {
    const second = { ...summary, id: 9, state: "EnCours" };
    const fixed = { ...delivery, id: 10, order: 1, city: "Arras", arrivedAt: stamp };
    const later = { ...delivery, id: 40, order: 3, city: "Douai" };
    let finish!: (value: Response) => void;
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/operations/run/tours") return response({ items: [summary, second] });
      if (path === "/api/operations/run/tours/8") return new Promise<Response>((resolve) => { finish = resolve; });
      if (path === "/api/operations/run/tours/9") {
        return response({ ...second, stops: [later, fixed, delivery], parcels: [], incidents: [] });
      }
      if (path === "/api/operations/run/tours/9/commands") {
        expect(JSON.parse(String(init?.body))).toMatchObject({ kind: "reorder", stopIds: [40, 30] });
        return response({ revision: "9007199254740994" });
      }
      throw new Error(`Unexpected ${path}`);
    });
    vi.stubGlobal("fetch", fetch);
    render(<RunBoard scope="operations" getToken={getToken} commandJournal={new Map()} />);
    await openTour();
    await waitFor(() => expect(finish).toBeDefined());
    await openTour(9);
    fireEvent.click(await screen.findByRole("button", { name: "Monter : 3. Livraison · Douai" }));
    expect(fetch.mock.calls.find(([path]) => path.endsWith("/8"))?.[1]?.signal?.aborted).toBe(true);
    await act(async () => finish(response(plannedTour)));
    expect(screen.queryByRole("heading", { name: "Tournée #8" })).toBeNull();
    fireEvent.click(getButton("Enregistrer le nouvel ordre"));
    expect(await screen.findByText("Action confirmée par le serveur.")).toBeTruthy();
  });
});

describe("Chauffeur", () => {
  it("uses only the driver API after Entra sign-in and follows server-confirmed loading, departure and arrival", async () => {
    let tour: RunTour = { ...plannedTour, stops: [delivery], parcels: [{ ...parcel, charged: false, state: "Enregistre" }] };
    const sent: string[] = [];
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/config") return response({ auth: { tenantId: trackingNumber, clientId: depositId, scope: "r4t" } });
      expect(init?.headers).toMatchObject({ Authorization: "Bearer test-token" });
      if (path === "/api/driver/run/tours") return response({ items: [summary] });
      if (path === "/api/driver/run/tours/8") return response(tour);
      if (path !== "/api/driver/run/tours/8/commands") throw new Error(`Unexpected ${path}`);
      const body = JSON.parse(String(init?.body));
      expect(body.revision).toBe(tour.revision);
      sent.push(body.kind);
      if (body.kind === "load") {
        expect(body.trackingNumber).toBe(trackingNumber);
        tour = { ...tour, parcels: [{ ...parcel, state: "EnTransit" }] };
      } else if (body.kind === "start") {
        tour = { ...tour, state: "EnCours", parcels: [parcel] };
      } else if (body.kind === "arrive") {
        expect(body.stopId).toBe(delivery.id);
        tour = visitingTour;
      }
      tour = { ...tour, revision: String(BigInt(body.revision) + 1n) };
      return response({ revision: tour.revision });
    });
    vi.stubGlobal("fetch", fetch);
    const beforeRedirect = render(<App />);
    fireEvent.click(getButton("Chauffeur"));
    const login = await screen.findByRole<HTMLButtonElement>("button", { name: "Se connecter avec Microsoft Entra" });
    await waitFor(() => expect(login.disabled).toBe(false));
    fireEvent.click(login);
    const returnPage = new URL("/?espace=driver", window.location.origin);
    expect(authMock.loginRedirect).toHaveBeenCalledWith({
      scopes: ["r4t"],
      redirectStartPage: returnPage.href,
    });
    expect(screen.queryByLabelText("Tournée à ouvrir")).toBeNull();
    beforeRedirect.unmount();
    authMock.handleRedirectPromise.mockResolvedValue({ account: { homeAccountId: "driver-test" } });
    window.history.replaceState(null, "", returnPage.href);
    render(<App />);
    await openTour();
    fireEvent.click(await screen.findByRole("button", { name: "Enregistrer le chargement" }));
    expect(await screen.findByText("En transit · Chargé")).toBeTruthy();
    fireEvent.click(getButton("Démarrer la tournée"));
    fireEvent.click(await screen.findByRole("button", { name: "Enregistrer l’arrivée" }));
    expect(await screen.findByRole("form", { name: "Enregistrer une tentative" })).toBeTruthy();
    expect(sent).toEqual(["load", "start", "arrive"]);
    expect(fetch.mock.calls.every(([path]) => path === "/api/config" || path.startsWith("/api/driver/"))).toBe(true);
  });

  it("reports a rejected Entra callback without exposing details and allows a retry", async () => {
    authMock.handleRedirectPromise.mockRejectedValue({
      errorCode: "invalid_grant",
      errorMessage: "AADSTS50076: provider detail not for display",
    });
    const fetch = vi.fn(async () => response({ auth: {
      tenantId: "2a747a07-3aaa-4b5b-8d9a-a5bbd3408632",
      clientId: "5353f590-2ebc-4828-aeef-78fdcfd21671",
      scope: "api://5353f590-2ebc-4828-aeef-78fdcfd21671/Cockpit.Access",
    } }));
    vi.stubGlobal("fetch", fetch);
    window.history.replaceState(null, "", "/?espace=operations");
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("AADSTS50076");
    expect(alert.textContent).not.toContain("provider detail");
    expect(getButton("Se connecter avec Microsoft Entra").disabled).toBe(false);
    expect(fetch.mock.calls).toHaveLength(1);
  });

  it("requires a confirmed private binary deposit and recipient before sending a successful attempt", async () => {
    const file = new File(["image bytes"], "capture.png", { type: "image/png" });
    let finish!: (value: Response) => void;
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/driver/run/tours") return response({ items: [summary] });
      if (path === "/api/driver/run/tours/8") return response(visitingTour);
      if (path.endsWith(`/parcels/${trackingNumber}/photo`)) {
        expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "image/png" }, body: file });
        return new Promise<Response>((resolve) => { finish = resolve; });
      }
      if (path === "/api/driver/run/tours/8/commands") {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          kind: "attempt", trackingNumber, outcome: "Livre", recipientName: "Réception Test", depositId,
        });
        return response({ revision: "9007199254740994", attemptId: 1, proofId: 2 });
      }
      throw new Error(`Unexpected ${path}`);
    });
    vi.stubGlobal("fetch", fetch);
    render(<RunBoard scope="driver" getToken={getToken} commandJournal={new Map()} />);
    await openTour();
    fireEvent.change(await screen.findByLabelText("Nom de la personne ayant réceptionné le colis"), {
      target: { value: "Réception Test" },
    });
    expect(getButton("Confirmer la livraison").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/^Photo privée/), { target: { files: [file] } });
    fireEvent.click(getButton("Déposer la photo privée"));
    await waitFor(() => expect(finish).toBeDefined());
    expect(screen.getByRole("button", { name: "Confirmer la livraison" }).matches(":disabled")).toBe(true);
    expect(screen.queryByText(/Dépôt privé confirmé jusqu/)).toBeNull();
    finish(response({ id: depositId, expiresAt: new Date(Date.now() + 300_000).toISOString() }, 201));
    expect(await screen.findByText(/Livraison non confirmée/)).toBeTruthy();
    fireEvent.click(getButton("Confirmer la livraison"));
    expect(await screen.findByText("Action confirmée par le serveur.")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("does not automatically repeat an ambiguous upload and sends failures without private proof fields", async () => {
    const file = new File(["image bytes"], "capture.jpg", { type: "image/jpeg" });
    const sent: unknown[] = [];
    let tour = visitingTour;
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/driver/run/tours") return response({ items: [summary] });
      if (path === "/api/driver/run/tours/8") return response(tour);
      if (path.endsWith("/photo")) throw new Error("network reset");
      if (path !== "/api/driver/run/tours/8/commands") throw new Error(`Unexpected ${path}`);
      const body = JSON.parse(String(init?.body));
      sent.push(body);
      tour = { ...tour, revision: "9007199254740994", parcels: [{ ...parcel, outcome: "Absent" }] };
      return response({ revision: tour.revision, attemptId: 1 });
    });
    vi.stubGlobal("fetch", fetch);
    render(<RunBoard scope="driver" getToken={getToken} commandJournal={new Map()} />);
    await openTour();
    fireEvent.change(await screen.findByLabelText(/^Photo privée/), { target: { files: [file] } });
    fireEvent.click(getButton("Déposer la photo privée"));
    expect((await screen.findByRole("alert")).textContent).toContain("aucun renvoi automatique");
    expect(sent).toEqual([]);
    fireEvent.change(screen.getByLabelText("Résultat de la tentative"), { target: { value: "Absent" } });
    fireEvent.click(getButton("Enregistrer l’échec"));
    expect(await screen.findByText("Tentative : Destinataire absent")).toBeTruthy();
    expect(screen.getByText("En cours de livraison · Chargé")).toBeTruthy();
    expect(sent).toEqual([{ key: expect.any(String), revision: summary.revision,
      kind: "attempt", trackingNumber, outcome: "Absent" }]);
    expect(fetch.mock.calls.filter(([path]) => path.endsWith("/photo"))).toHaveLength(1);
  });

  it("can close the last visit and still resolve its recorded delay", async () => {
    let tour: RunTour = { ...visitingTour, parcels: [{ ...parcel, outcome: "Refuse" }] };
    const sent: unknown[] = [];
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/driver/run/tours") return response({ items: [summary] });
      if (path === "/api/driver/run/tours/8") return response(tour);
      if (path !== "/api/driver/run/tours/8/commands") throw new Error(`Unexpected ${path}`);
      const body = JSON.parse(String(init?.body));
      sent.push(body);
      if (body.kind === "delay") {
        tour = { ...tour, incidents: [{ id: 2, kind: "Retard", reason: "Incident fictif",
          startsAt: stamp, endsAt: "2026-12-15T10:20:00.000Z", resolvedAt: null }] };
      } else if (body.kind === "close") {
        tour = { ...tour, state: "Terminee", stops: [{ ...delivery, arrivedAt: stamp, closedAt: stamp }] };
      } else if (body.kind === "resolveDelay") {
        tour = { ...tour, incidents: tour.incidents.map((incident) => ({ ...incident, resolvedAt: stamp })) };
      }
      tour = { ...tour, revision: String(BigInt(body.revision) + 1n) };
      return response({ revision: tour.revision });
    });
    vi.stubGlobal("fetch", fetch);
    render(<RunBoard scope="driver" getToken={getToken} commandJournal={new Map()} />);
    await openTour();
    fireEvent.change(await screen.findByLabelText("Durée du retard (minutes)"), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Motif interne du retard"), { target: { value: "Incident fictif" } });
    fireEvent.click(getButton("Enregistrer le retard"));
    expect(await screen.findByText("Non résolu")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Signaler un retard" })).toBeNull();
    fireEvent.click(getButton("Clôturer la visite"));
    expect(await screen.findByText(/Terminée · Véhicule/)).toBeTruthy();
    fireEvent.click(getButton("Résoudre le retard #2"));
    expect(await screen.findByText(/Résolu le/)).toBeTruthy();
    expect(sent).toEqual([
      { key: expect.any(String), revision: summary.revision, kind: "delay", minutes: 20, reason: "Incident fictif" },
      { key: expect.any(String), revision: "9007199254740994", kind: "close", stopId: 30 },
      { key: expect.any(String), revision: "9007199254740995", kind: "resolveDelay", incidentId: 2 },
    ]);
  });
});

describe("Navigation interne", () => {
  it("opens exploitation by default without a client section or public tracking request", async () => {
    const fetch = vi.fn(async () => response({ auth: null }));
    vi.stubGlobal("fetch", fetch);
    render(<App />);
    expect(await screen.findByText(/Accès interne fermé/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Exploitation" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Suivi client" })).toBeNull();
    expect(screen.queryByLabelText("Numéro de suivi")).toBeNull();
    expect(fetch.mock.calls).toHaveLength(1);
  });
});
