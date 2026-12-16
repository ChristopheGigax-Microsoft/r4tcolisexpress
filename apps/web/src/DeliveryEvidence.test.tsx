// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeliveryEvidence } from "./DeliveryEvidence";

const trackingNumber = "2a747a07-3aaa-4b5b-8d9a-a5bbd3408632";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("delivery evidence display", () => {
  it("does not fetch a private image until explicitly requested, then revokes its preview", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      trackingNumber, state: "Livre", checkedAt: "2026-12-15T12:00:00Z", warnings: [],
      attempts: [{ id: 2, tourId: 1, recordedAt: "2026-12-15T11:00:00Z", result: "Livre",
        proof: { id: 8, recordedAt: "2026-12-15T11:00:00Z",
          recipientName: "Personne fictive", hasPhotoReference: true } }],
    }))).mockResolvedValueOnce(new Response(new Blob(["jpeg"]), { headers: { "content-type": "image/jpeg" } }));
    vi.stubGlobal("fetch", fetch);
    URL.createObjectURL = vi.fn().mockReturnValue("blob:private-photo");
    URL.revokeObjectURL = vi.fn();
    const view = render(<DeliveryEvidence trackingNumber={trackingNumber}
      getToken={async () => "valid-employee-token"} />);
    const button = await screen.findByRole("button", { name: /Consulter la photo/ });
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    await screen.findByAltText("Photo privée de la preuve de livraison 8");
    expect(fetch.mock.calls[1]?.[0]).toBe("/api/operations/media/proofs/8");
    expect(fetch.mock.calls[1]?.[1].headers.Authorization).toBe("Bearer valid-employee-token");
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:private-photo");
  });

  it("reports evidence read failures without claiming an empty history", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("SQL indisponible")));
    render(<DeliveryEvidence trackingNumber={trackingNumber} getToken={async () => "token"} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("SQL indisponible"));
    expect(screen.queryByText("Aucune tentative enregistrée.")).toBeNull();
  });
});
