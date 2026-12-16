// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SystemEvents } from "./SystemEvents";

const getToken = async () => "operations-token";
const assistance = {
  simulated: true,
  driver: { id: "1", firstName: "Alice", lastName: "Test", phone: "+33 (1) 99 00 00 01" },
  nearbyDriver: { id: "2", firstName: "Bob", lastName: "Test", phone: "01 99 00 00 02" },
  distanceKm: 6.5, travelMinutes: 13,
};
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

async function openEvent(reply: () => Promise<Response> = async () => Response.json(assistance)) {
  const fetch = vi.fn(async (path: string, _init?: RequestInit) => {
    if (path.endsWith("/assistance")) return reply();
    return Response.json({ checkedAt: "2026-12-16T12:00:00Z",
      items: [{ name: "Panne véhicule", description: "<img src=x>" }] });
  });
  vi.stubGlobal("fetch", fetch);
  render(<SystemEvents getToken={getToken} />);
  fireEvent.click(screen.getByRole("button", { name: "Consulter les événements" }));
  const trigger = await screen.findByRole("button", { name: /Panne véhicule/ });
  expect(fetch).toHaveBeenCalledTimes(1);
  trigger.focus();
  fireEvent.click(trigger);
  return { fetch, trigger, dialog: screen.getByRole("dialog") };
}

describe("event assistance", () => {
  it("opens three solutions with SQL phone links and unverified proximity clearly marked", async () => {
    const { fetch, dialog, trigger } = await openEvent();
    expect(await within(dialog).findByText("Alice Test")).toBeTruthy();
    expect(within(dialog).getByText("Bob Test")).toBeTruthy();
    expect(within(dialog).getAllByRole("article")).toHaveLength(3);
    expect(within(dialog).getByText(/chauffeur est associé aléatoirement/)).toBeTruthy();
    expect(within(dialog).getByText(/Repère indicatif : 6,5 km/).textContent).toContain("13 min");
    expect(within(dialog).getByText("Distance et durée non mesurées.")).toBeTruthy();
    const garage = within(dialog).getByRole("article", { name: /Contacter un garage/ });
    expect(within(garage).getByText("Garage Assistance R4T")).toBeTruthy();
    expect(within(garage).getByText("01 99 00 00 01")).toBeTruthy();
    expect(within(garage).getByText(/Aucun appel réel ne sera passé/)).toBeTruthy();
    fireEvent.click(within(garage).getByRole("button", { name: "Préparer l’appel au garage" }));
    expect(within(garage).getByRole("status").textContent).toBe("Aucun appel n’a été passé.");
    expect(within(garage).queryByRole("link")).toBeNull();
    expect(dialog.textContent).not.toMatch(/simul[ée]/i);
    expect(within(dialog).getByRole("link", { name: /Appeler le chauffeur/ }).getAttribute("href"))
      .toBe("tel:+33199000001");
    expect(within(dialog).getByRole("link", { name: /Appeler le renfort/ }).getAttribute("href"))
      .toBe("tel:0199000002");
    expect(fetch).toHaveBeenCalledWith("/api/operations/system-events/assistance",
      expect.objectContaining({ headers: { Authorization: "Bearer operations-token" } }));
    expect(document.querySelector("img")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Fermer" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("");
  });

  it("does not invent missing contacts or create unsafe phone links", async () => {
    const { dialog } = await openEvent(async () => Response.json({
      ...assistance, driver: { ...assistance.driver, phone: "javascript:alert(1)" },
      nearbyDriver: null, distanceKm: null, travelMinutes: null,
    }));
    expect(await within(dialog).findByText(/Téléphone absent ou non composable/)).toBeTruthy();
    expect(within(dialog).getByText("Aucun chauffeur actif disponible.")).toBeTruthy();
    expect(within(dialog).queryAllByRole("link")).toHaveLength(0);
    expect(within(dialog).queryByText(/Repère indicatif/)).toBeNull();
  });

  it("shows a SQL error and retries contacts without reloading organizer events", async () => {
    const reply = vi.fn().mockResolvedValueOnce(Response.json({
      error: { code: "UNAVAILABLE", message: "Contacts indisponibles.", requestId: "ref" },
    }, { status: 503 })).mockResolvedValueOnce(Response.json(assistance));
    const { fetch, dialog } = await openEvent(reply);
    expect((await within(dialog).findByRole("alert")).textContent).toContain("Contacts indisponibles.");
    expect(within(dialog).queryByRole("link")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Réessayer les contacts" }));
    expect(await within(dialog).findByText("Alice Test")).toBeTruthy();
    expect(fetch.mock.calls.filter(([path]) => !path.endsWith("/assistance"))).toHaveLength(1);
  });

  it("cancels a pending contact request on Escape and ignores late replies", async () => {
    let resolve: ((response: Response) => void) | undefined;
    const { fetch, dialog } = await openEvent(() => new Promise<Response>((done) => { resolve = done; }));
    await within(dialog).findByRole("status");
    const init = fetch.mock.calls[1]?.[1];
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(init?.signal?.aborted).toBe(true);
    await act(async () => { resolve?.(Response.json(assistance)); });
    expect(screen.queryByText("Alice Test")).toBeNull();
  });
});
