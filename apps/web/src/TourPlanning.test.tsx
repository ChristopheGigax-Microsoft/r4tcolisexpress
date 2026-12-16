// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TourPlanning } from "./TourPlanning";

const getToken = async () => "test-only";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const activeDriver = { kind: "drivers", id: 2, firstName: "Camille", lastName: "Test", active: true };
const truck = { kind: "trucks", id: 3, name: "Fourgon fictif", registration: "DEMO-03", warehouseId: null };
const driversPath = "/api/operations/catalog/drivers";
const trucksPath = "/api/operations/catalog/trucks";
const planningPath = "/api/operations/planned-tours";
const startLabel = "Début prévu (heure de Paris)";
const endLabel = "Fin prévue (heure de Paris)";

async function fillTour(driver = activeDriver) {
  await screen.findByRole("option", { name: `${driver.firstName} ${driver.lastName} · #${driver.id}` });
  await screen.findByRole("option", { name: "Fourgon fictif · DEMO-03 · #3" });
  for (const [label, value] of [
    ["Chauffeur actif", String(driver.id)], ["Véhicule", "3"],
    [startLabel, "2026-12-18T08:00"],
    [endLabel, "2026-12-18T09:00"],
  ]) fireEvent.change(screen.getByLabelText(label!), { target: { value } });
}

function resourceResponse(path: string) {
  if (path === `${driversPath}?page=1&pageSize=100`) {
    return Response.json({ items: [activeDriver], total: 1, page: 1, pageSize: 100 });
  }
  if (path === `${trucksPath}?page=1&pageSize=100`) {
    return Response.json({ items: [truck], total: 1, page: 1, pageSize: 100 });
  }
  throw new Error(`Unexpected request: ${path}`);
}

describe("planning confirmation", () => {
  it("offers active drivers across pages and submits selected resources only once", async () => {
    let finish!: (response: Response) => void;
    const fetch = vi.fn(async (path: string) => {
      if (path === planningPath) return new Promise<Response>((resolve) => { finish = resolve; });
      if (path === `${driversPath}?page=1&pageSize=100`) {
        return Response.json({ items: Array.from({ length: 100 }, (_, index) => ({
          ...activeDriver, id: index + 10, active: false, lastName: "Inactif",
        })), total: 101, page: 1, pageSize: 100 });
      }
      if (path === `${driversPath}?page=2&pageSize=100`) {
        return Response.json({ items: [{ ...activeDriver, id: 110 }], total: 101, page: 2, pageSize: 100 });
      }
      return resourceResponse(path);
    });
    vi.stubGlobal("fetch", fetch);
    const onCommitted = vi.fn();
    render(<TourPlanning getToken={getToken} disabled={false} onCommitted={onCommitted} />);
    const form = screen.getByRole("form", { name: "Planifier une tournée" });
    expect(screen.getByRole("button", { name: "Enregistrer le planning" }).matches(":disabled")).toBe(true);
    await fillTour({ ...activeDriver, id: 110 });
    expect(screen.queryByRole("option", { name: /Inactif/ })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>(startLabel).type).toBe("datetime-local");
    expect(screen.getByLabelText<HTMLInputElement>(endLabel).type).toBe("datetime-local");
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(fetch.mock.calls.filter(([path]) => path === planningPath)).toHaveLength(1));
    expect(onCommitted).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledWith(planningPath, expect.objectContaining({
      method: "PUT", body: JSON.stringify({ driverId: 110, truckId: 3,
        plannedStart: "2026-12-18T07:00:00.000Z", plannedEnd: "2026-12-18T08:00:00.000Z" }),
    }));
    finish(new Response(JSON.stringify({ outcome: "created", id: 8 })));
    await waitFor(() => expect(onCommitted).toHaveBeenCalledWith({ outcome: "created", id: 8 }));
  });

  it.each([
    ["2026-03-29T02:30", "2026-03-29T04:30", "n’existe pas à Paris"],
    ["2026-10-25T02:30", "2026-10-25T04:30", "se produit deux fois à Paris"],
    ["2026-07-08T09:00", "2026-07-08T08:00", "La fin prévue doit être après le début prévu"],
  ])("rejects Paris slot %s–%s locally and allows correction", async (start, end, message) => {
    const fetch = vi.fn(async (path: string) => path === planningPath
      ? Response.json({ outcome: "created", id: 8 }) : resourceResponse(path));
    vi.stubGlobal("fetch", fetch);
    const onCommitted = vi.fn();
    render(<TourPlanning getToken={getToken} disabled={false} onCommitted={onCommitted} />);
    await fillTour();
    fireEvent.change(screen.getByLabelText(startLabel), { target: { value: start } });
    fireEvent.change(screen.getByLabelText(endLabel), { target: { value: end } });
    const form = screen.getByRole("form", { name: "Planifier une tournée" });
    fireEvent.submit(form);
    expect(screen.getByRole("alert").textContent).toContain(message);
    expect(fetch.mock.calls.some(([path]) => path === planningPath)).toBe(false);

    fireEvent.change(screen.getByLabelText(startLabel), { target: { value: "2026-07-08T08:00" } });
    fireEvent.change(screen.getByLabelText(endLabel), { target: { value: "2026-07-08T09:00" } });
    fireEvent.submit(form);
    await waitFor(() => expect(onCommitted).toHaveBeenCalledWith({ outcome: "created", id: 8 }));
    expect(fetch).toHaveBeenCalledWith(planningPath, expect.objectContaining({
      method: "PUT", body: JSON.stringify({ driverId: 2, truckId: 3,
        plannedStart: "2026-07-08T06:00:00.000Z", plannedEnd: "2026-07-08T07:00:00.000Z" }),
    }));
  });

  it("does not confirm or resend an uncertain action", async () => {
    const fetch = vi.fn(async (path: string) => {
      if (path === planningPath) throw new Error("Connexion interrompue");
      return resourceResponse(path);
    });
    vi.stubGlobal("fetch", fetch);
    const onCommitted = vi.fn();
    render(<TourPlanning getToken={getToken} disabled={false} onCommitted={onCommitted} />);
    await fillTour();
    const form = screen.getByRole("form", { name: "Planifier une tournée" });
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.submit(form);
    expect(fetch.mock.calls.filter(([path]) => path === planningPath)).toHaveLength(1);
    expect(onCommitted).not.toHaveBeenCalled();
  });

  it("keeps the form unavailable if a resource catalog cannot be loaded", async () => {
    const fetch = vi.fn(async (path: string) => {
      if (path.startsWith(trucksPath)) throw new Error("Véhicules indisponibles");
      return resourceResponse(path);
    });
    vi.stubGlobal("fetch", fetch);
    render(<TourPlanning getToken={getToken} disabled={false} onCommitted={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Actualiser le référentiel");
    expect(screen.getByRole("button", { name: "Enregistrer le planning" }).matches(":disabled")).toBe(true);
    fireEvent.submit(screen.getByRole("form", { name: "Planifier une tournée" }));
    expect(fetch.mock.calls.some(([path]) => path === planningPath)).toBe(false);
  });
});
