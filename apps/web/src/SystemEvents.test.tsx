// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SystemEvents } from "./SystemEvents";

const getToken = async () => "employee-token";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("system events", () => {
  it("requests events only on demand and displays unclassified, escaped descriptions", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      checkedAt: "2026-12-16T12:00:00Z",
      items: [{ name: "Route fermée", date: "2026-12-16T10:00:00Z", description: "<img src=x>" }, {}],
    })));
    vi.stubGlobal("fetch", fetch);
    render(<SystemEvents getToken={getToken} />);
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Consulter les événements" }));
    expect(await screen.findByText("Route fermée")).toBeTruthy();
    expect(screen.getByText("<img src=x>")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("Date non communiquée")).toBeTruthy();
    expect(screen.getByText(/ne sont pas automatiquement qualifiées/)).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/operations/system-events",
      expect.objectContaining({ headers: { Authorization: "Bearer employee-token" } }));
  });

  it("distinguishes an empty response from an unavailable service", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ checkedAt: "2026-12-16T12:00:00Z", items: [] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: { code: "EVENTS_UNAVAILABLE", message: "Service indisponible.", requestId: "ref" },
      }), { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    render(<SystemEvents getToken={getToken} />);
    fireEvent.click(screen.getByRole("button", { name: "Consulter les événements" }));
    expect(await screen.findByText("Aucun événement retourné sur cette période.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Consulter les événements" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Service indisponible.");
    expect(screen.queryByText("Aucun événement retourné sur cette période.")).toBeNull();
  });
});
