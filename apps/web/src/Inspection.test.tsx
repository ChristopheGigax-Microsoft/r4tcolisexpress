// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Inspection } from "./Inspection";

const uuid = "00000000-0000-4000-8000-000000000001";
const parcel = { id: 8, trackingNumber: uuid, state: "Perdu" as const, senderId: 7, warehouseId: null, truckId: null };
const sender = {
  id: 7, name: "Expéditeur fictif", city: "Lyon", country: "France",
  address: "Adresse fictive", postalCode: "69000", phone: null, email: null,
};
const page = { items: [parcel], total: 1, page: 1, pageSize: 25 };
const getToken = async () => "test-only";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("protected operations inspection", () => {
  it("opens a sender fiche and links to the sender's parcels with authenticated requests", async () => {
    const fetch = vi.fn(async (path: string) =>
      new Response(JSON.stringify(path.includes("/senders/") ? sender : page)));
    vi.stubGlobal("fetch", fetch);
    const onSelectParcel = vi.fn();
    render(<Inspection selection={{ kind: "sender", sender }} getToken={getToken}
      onClose={vi.fn()} onSelectParcel={onSelectParcel} />);
    expect(await screen.findByText(/Adresse fictive/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(uuid) }));
    expect(onSelectParcel).toHaveBeenCalledWith(parcel);
    expect(fetch).toHaveBeenCalledWith("/api/operations/parcels?senderId=7&page=1&pageSize=25",
      expect.objectContaining({ headers: { Authorization: "Bearer test-only" } }));
  });

  it("refreshes parcel state and shows its actual history without coercing BIGINT IDs", async () => {
    vi.stubGlobal("fetch", vi.fn(async (path: string) => new Response(JSON.stringify(
      path.includes("/history") ? { items: [{
        id: "9223372036854775806", state: "EnTransit", recordedAt: "2026-12-15T10:00:00Z",
      }] } : { ...parcel, state: "EnTransit", version: "A".repeat(64) },
    ))));
    render(<Inspection selection={{ kind: "parcel", parcel }} getToken={getToken}
      onClose={vi.fn()} onSelectParcel={vi.fn()} />);
    expect(await screen.findByText("En transit")).toBeTruthy();
    expect(screen.queryByText("Déclaré perdu")).toBeNull();
    expect(screen.getByText(/Expéditeur #7/)).toBeTruthy();
  });

  it("reports a refused detail request rather than retaining stale sensitive details", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      error: { code: "FORBIDDEN", message: "Accès refusé.", requestId: "test-reference" },
    }), { status: 403 })));
    render(<Inspection selection={{ kind: "sender", sender }} getToken={getToken}
      onClose={vi.fn()} onSelectParcel={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Accès refusé");
    expect(screen.queryByText(/Adresse fictive/)).toBeNull();
  });
});
