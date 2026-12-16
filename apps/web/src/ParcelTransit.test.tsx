// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParcelTransit } from "./ParcelTransit";

const uuid = "00000000-0000-4000-8000-000000000001";
const parcel = { id: 8, trackingNumber: uuid, state: "Enregistre" as const, senderId: 7,
  warehouseId: 3, truckId: null, version: "A".repeat(64) };
const getToken = async () => "test-only";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("conditional transit confirmation", () => {
  it("disables double submission and waits for server confirmation, with a conditional authenticated request", async () => {
    let respond: ((response: Response) => void) | undefined;
    const pending = new Promise<Response>((resolve) => { respond = resolve; });
    const fetch = vi.fn().mockReturnValue(pending);
    vi.stubGlobal("fetch", fetch);
    const committed = vi.fn();
    render(<ParcelTransit parcel={parcel} getToken={getToken} onCommitted={committed} />);
    fireEvent.change(screen.getByLabelText("Motif de l’opération"), { target: { value: "Pris en charge" } });
    const button = screen.getByRole("button");
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(committed).not.toHaveBeenCalled();
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(fetch).toHaveBeenCalledWith(`/api/operations/parcels/${uuid}/transit`, expect.objectContaining({
      method: "PUT", body: JSON.stringify({ reason: "Pris en charge" }),
      headers: { Authorization: "Bearer test-only", "Content-Type": "application/json",
        "If-Match": `"${parcel.version}"` },
    }));
    respond?.(new Response(JSON.stringify({ ...parcel, state: "EnTransit", version: "B".repeat(64) })));
    await waitFor(() => expect(committed).toHaveBeenCalledTimes(1));
  });

  it("requires a fresh read after a conflict instead of resending the command", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { message: "Le colis a changé.", requestId: "test-reference" },
    }), { status: 412 }));
    vi.stubGlobal("fetch", fetch);
    const committed = vi.fn();
    render(<ParcelTransit parcel={parcel} getToken={getToken} onCommitted={committed} />);
    fireEvent.change(screen.getByLabelText("Motif de l’opération"), { target: { value: "Pris en charge" } });
    fireEvent.click(screen.getByRole("button"));
    expect((await screen.findByRole("alert")).textContent).toContain("Relisez la fiche");
    fireEvent.click(screen.getByRole("button"));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(committed).not.toHaveBeenCalled();
  });
});
