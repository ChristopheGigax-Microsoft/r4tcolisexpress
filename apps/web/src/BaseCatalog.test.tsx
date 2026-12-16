// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BaseCatalog } from "./BaseCatalog";

const getToken = async () => "test-only";
const emptyPage = { items: [], total: 0, page: 1, pageSize: 25 };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("existing-model catalog", () => {
  it("counts assigned parcels even when no stop has been assigned", async () => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => new Response(JSON.stringify(
      path.includes("/stops") ? { items: [] }
        : path.includes("/tours?") ? { ...emptyPage, total: 1, items: [{
          kind: "tours", id: 3, driverId: 2, truckId: 4, state: "Planifiee",
          plannedStart: "2026-12-15T10:00:00Z", plannedEnd: null, actualStart: null, actualEnd: null,
          assignedParcels: 3, unplannedParcels: 1,
        }] } : emptyPage,
    ))));
    render(<BaseCatalog getToken={getToken} />);
    await screen.findByText("Aucun enregistrement.");
    fireEvent.change(screen.getByLabelText("Référentiel"), { target: { value: "tours" } });
    expect(await screen.findByText("3 colis affectés · 1 sans étape de collecte ni livraison")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tournée #3 · Planifiee" }));
    expect(await screen.findByText("Aucune étape enregistrée.")).toBeTruthy();
  });

  it("shows a real empty tour list without inventing a demonstration route", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(emptyPage)));
    vi.stubGlobal("fetch", fetch);
    render(<BaseCatalog getToken={getToken} />);
    await screen.findByText("Aucun enregistrement.");
    fireEvent.change(screen.getByLabelText("Référentiel"), { target: { value: "tours" } });
    expect(await screen.findByText("Aucune tournée enregistrée en base SQL.")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/operations/catalog/tours?page=1&pageSize=25",
      expect.objectContaining({ headers: { Authorization: "Bearer test-only" } }));
  });

  it("does not claim vehicle load feasibility when capacities are absent", async () => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => new Response(JSON.stringify(
      path.includes("/trucks?") ? { ...emptyPage, total: 1, items: [{
        kind: "trucks", id: 22, name: "Petit camion fictif", registration: "FICTIF", warehouseId: null,
      }] } : emptyPage,
    ))));
    render(<BaseCatalog getToken={getToken} />);
    await screen.findByText("Aucun enregistrement.");
    fireEvent.change(screen.getByLabelText("Référentiel"), { target: { value: "trucks" } });
    expect(await screen.findByText(/Petit camion fictif/)).toBeTruthy();
    expect(screen.getByText(/faisabilité du chargement n’est pas validée/)).toBeTruthy();
  });
});
