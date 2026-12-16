// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutomaticPlanning } from "./AutomaticPlanning";

const getToken = async () => "operations-token";
const trackingNumber = "00000000-0000-4000-8000-000000000001";
const proposal = { fingerprint: "a".repeat(64), considered: 2, truncated: true,
  warnings: ["Ordre postal sans calcul routier."],
  tours: [{ driverId: 2, driverName: "Alice", truckId: 3, truckName: "Fourgon AB-123-CD",
    weightKg: 8, volumeLitres: 20, estimatedMinutes: 25, capacityVerified: false,
    stops: [{ address: "1 rue des Colis", postalCode: "59000", city: "Lille", country: "France",
      trackingNumbers: [trackingNumber] }] }],
  excluded: [{ trackingNumber: "00000000-0000-4000-8000-000000000002", reason: "Capacité épuisée." }],
};
const reply = (data: unknown, status = 200) => Response.json(data, { status });
const catalog = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 100 });

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true,
    value(this: HTMLDialogElement) { this.setAttribute("open", ""); },
  });
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});

function fixture() {
  let previewHandler = async () => reply(proposal);
  let commitHandler = async () => reply({ tourIds: [17] });
  const fetch = vi.fn(async (path: string, init?: RequestInit): Promise<Response> => {
    if (path.includes("/catalog/warehouses")) return reply(catalog([
      { kind: "warehouses", id: 1, name: "Dépôt Nord", city: "Lille", country: "France" },
    ]));
    if (path.includes("/catalog/drivers")) return reply(catalog([
      { kind: "drivers", id: 2, firstName: "Alice", lastName: "Martin", active: true },
      { kind: "drivers", id: 4, firstName: "Bob", lastName: "Inactif", active: false },
    ]));
    if (path.includes("/catalog/trucks")) return reply(catalog([
      { kind: "trucks", id: 3, name: "Fourgon", registration: "AB-123-CD", warehouseId: 1 },
      { kind: "trucks", id: 5, name: "Autre dépôt", registration: "EF-456-GH", warehouseId: 9 },
    ]));
    expect(init?.headers).toMatchObject({ Authorization: "Bearer operations-token" });
    if (path.endsWith("/preview")) return previewHandler();
    if (path.endsWith("/commit")) return commitHandler();
    throw new Error(`Unexpected ${path}`);
  });
  vi.stubGlobal("fetch", fetch);
  const onCommitted = vi.fn();
  const journal = new Map<string, string>();
  const props = { getToken, onCommitted, commandJournal: journal };
  const view = render(<AutomaticPlanning {...props} />);
  const commits = () => fetch.mock.calls.filter(([path]) => path.endsWith("/commit"));
  return { fetch, view, props, commits, onCommitted, journal,
    preview: (handler: typeof previewHandler) => { previewHandler = handler; },
    commit: (handler: typeof commitHandler) => { commitHandler = handler; } };
}

async function prepare() {
  fireEvent.click(screen.getByRole("button", { name: "Générer des tournées" }));
  await screen.findByRole("option", { name: "Dépôt Nord · Lille" });
  fireEvent.change(screen.getByLabelText("Dépôt de départ et de retour"), { target: { value: "1" } });
  fireEvent.change(screen.getByLabelText("Début prévu (heure de Paris)"), { target: { value: "2026-12-18T08:00" } });
  fireEvent.change(screen.getByLabelText("Fin prévue (heure de Paris)"), { target: { value: "2026-12-18T12:00" } });
  fireEvent.click(screen.getByLabelText("Alice Martin"));
  fireEvent.click(screen.getByLabelText("Fourgon · AB-123-CD"));
}
async function generate() {
  await prepare();
  fireEvent.click(screen.getByRole("button", { name: "Calculer les propositions" }));
  await screen.findByRole("heading", { name: "Vérifier la proposition" });
}

describe("automatic planning wizard", () => {
  it("previews only, displays limits and exclusions, and persists only after explicit confirmation", async () => {
    const f = fixture();
    await generate();
    expect(screen.queryByLabelText(/Inactif/)).toBeNull();
    expect(screen.queryByLabelText(/Autre dépôt/)).toBeNull();
    expect(screen.getByText("Capacité épuisée.")).toBeTruthy();
    expect(screen.getByText(/Jusqu’à 100 colis/)).toBeTruthy();
    expect(f.commits()).toHaveLength(0);
    const previewCall = f.fetch.mock.calls.find(([path]) => path.endsWith("/preview"));
    expect(JSON.parse(String(previewCall?.[1]?.body))).toMatchObject({
      warehouseId: 1, driverIds: [2], truckIds: [3],
      plannedStart: "2026-12-18T07:00:00.000Z", plannedEnd: "2026-12-18T11:00:00.000Z",
    });
    const create = screen.getByRole<HTMLButtonElement>("button", { name: "Créer les tournées proposées" });
    expect(create.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /J’ai vérifié/ }));
    fireEvent.click(create);
    fireEvent.click(create);
    expect(await screen.findByText(/Création confirmée : tournée #17/)).toBeTruthy();
    expect(f.commits()).toHaveLength(1);
    expect(f.onCommitted).toHaveBeenCalledOnce();
    expect(f.journal.size).toBe(0);
  });

  it("preserves the original request after a lost response and reopening the overlay", async () => {
    const f = fixture();
    f.commit(async () => { throw new Error("Connexion interrompue"); });
    await generate();
    fireEvent.click(screen.getByRole("checkbox", { name: /J’ai vérifié/ }));
    fireEvent.click(screen.getByRole("button", { name: "Créer les tournées proposées" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    const body = f.commits()[0]?.[1]?.body;
    expect(f.onCommitted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    fireEvent.click(screen.getByRole("button", { name: "Générer des tournées" }));
    f.commit(async () => reply({ tourIds: [17] }));
    fireEvent.click(screen.getByRole("button", { name: "Vérifier la même demande" }));
    expect(await screen.findByText(/Création confirmée/)).toBeTruthy();
    expect(f.commits()[1]?.[1]?.body).toBe(body);
  });

  it("returns to parameters on a confirmed stale-proposal refusal", async () => {
    const f = fixture();
    f.commit(async () => reply({ error: {
      code: "PROPOSAL_STALE", message: "Les colis ont changé.", requestId: "test",
    } }, 409));
    await generate();
    fireEvent.click(screen.getByRole("checkbox", { name: /J’ai vérifié/ }));
    fireEvent.click(screen.getByRole("button", { name: "Créer les tournées proposées" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Les colis ont changé");
    expect(screen.getByRole("button", { name: "Calculer les propositions" })).toBeTruthy();
    expect(f.journal.size).toBe(0);
  });

  it("prevents duplicate previews and reports empty proposals without a create action", async () => {
    const f = fixture();
    let finish!: (value: Response) => void;
    f.preview(() => new Promise((resolve) => { finish = resolve; }));
    await prepare();
    const button = screen.getByRole("button", { name: "Calculer les propositions" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(finish).toBeDefined());
    expect(f.fetch.mock.calls.filter(([path]) => path.endsWith("/preview"))).toHaveLength(1);
    await act(async () => finish(reply({ ...proposal, tours: [], excluded: [] })));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Créer les tournées proposées" }).disabled).toBe(true);
  });
});
