// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParcelAttention } from "./ParcelAttention";

const getToken = async () => "test-only";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("parcel attention", () => {
  it("requires a user-chosen threshold and presents missing history without declaring a loss", async () => {
    const parcel = { id: 8, trackingNumber: "00000000-0000-4000-8000-000000000001",
      state: "EnTransit", senderId: 7, warehouseId: null, truckId: null, lastEventAt: null };
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      items: [parcel], checkedAt: "2026-12-15T12:00:00Z", hours: 24, page: 1, pageSize: 25, total: 1,
    })));
    vi.stubGlobal("fetch", fetch);
    const onSelect = vi.fn();
    render(<ParcelAttention getToken={getToken} onSelect={onSelect} />);
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Ancienneté du dernier jalon/), { target: { value: "24" } });
    fireEvent.click(screen.getByRole("button", { name: /Rechercher les colis/ }));
    expect(await screen.findByText(/Aucun jalon enregistré/)).toBeTruthy();
    expect(screen.getByText(/ne déclare pas de perte/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: parcel.trackingNumber }));
    expect(onSelect).toHaveBeenCalledWith(parcel);
    expect(fetch).toHaveBeenCalledWith("/api/operations/attention/parcels?hours=24&page=1&pageSize=25",
      expect.objectContaining({ headers: { Authorization: "Bearer test-only" } }));
  });

  it("allows a new search after changing the threshold during an unfinished request", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    render(<ParcelAttention getToken={getToken} onSelect={vi.fn()} />);
    const input = screen.getByLabelText(/Ancienneté du dernier jalon/);
    const button = screen.getByRole("button", { name: /Rechercher les colis/ }) as HTMLButtonElement;
    fireEvent.change(input, { target: { value: "24" } });
    fireEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
    fireEvent.change(input, { target: { value: "48" } });
    await waitFor(() => expect(button.disabled).toBe(false));
  });
});
