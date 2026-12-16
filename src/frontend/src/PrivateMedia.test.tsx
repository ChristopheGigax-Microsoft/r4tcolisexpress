// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrivateMedia } from "./PrivateMedia";

const tracking = "30000000-0000-4000-8000-000000000001";
const id = "40000000-0000-4000-8000-000000000001";
const getToken = async () => "test-session";
const staged = { id, trackingNumber: tracking, reference: `private-media:v1:${id}`,
  ticket: "private-test-ticket", expiresAt: "2099-12-15T21:40:00.000Z", outcome: "staged" };
const createObjectURL = vi.fn(() => "blob:private-photo");
const revokeObjectURL = vi.fn();

function choosePhoto(type = "image/png") {
  fireEvent.change(screen.getByLabelText("Numéro de suivi UUID"), { target: { value: tracking } });
  fireEvent.change(screen.getByLabelText(/Photo JPEG/), { target: {
    files: [new File(["photo"], "capture.png", { type })],
  } });
}
function setup() {
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL = revokeObjectURL;
  });
  const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(staged), { status: 201 }))
    .mockResolvedValueOnce(new Response(new Blob(["jpeg"]), { headers: { "Content-Type": "image/jpeg" } }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("private photo staging panel", () => {
  it("uses raw authenticated upload and a header-only ticket preview with no delivery claim", async () => {
    const fetch = setup();
    const { unmount } = render(<PrivateMedia getToken={getToken} />);
    choosePhoto();
    fireEvent.submit(screen.getByRole("form"));
    fireEvent.submit(screen.getByRole("form"));
    expect((await screen.findByRole("status")).textContent).toContain("Dépôt privé confirmé");
    expect(screen.getByText("dépôt privé, pas une preuve de livraison")).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenNthCalledWith(1, `/api/operations/media/parcels/${tracking}`, expect.objectContaining({
      method: "POST", body: expect.any(File),
      headers: { Authorization: "Bearer test-session", "Content-Type": "image/png" },
    }));
    expect(fetch).toHaveBeenNthCalledWith(2, `/api/operations/media/drafts/${id}`, expect.objectContaining({
      headers: { Authorization: "Bearer test-session", "X-Media-Ticket": staged.ticket },
    }));
    expect(screen.getByRole("img").getAttribute("src")).toBe("blob:private-photo");
    expect(document.body.innerHTML).not.toContain(staged.ticket);
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:private-photo");
  });

  it("revokes the old preview immediately when changing selection or session", async () => {
    setup();
    const { rerender } = render(<PrivateMedia getToken={getToken} />);
    choosePhoto();
    fireEvent.submit(screen.getByRole("form"));
    await screen.findByRole("img");
    fireEvent.change(screen.getByLabelText("Numéro de suivi UUID"), { target: { value: id } });
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:private-photo");
    rerender(<PrivateMedia getToken={async () => { throw new Error("Session fermée."); }} />);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("does not display stale media after a cancelled in-flight selection", async () => {
    const fetch = setup();
    let finish!: (response: Response) => void;
    fetch.mockReset().mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    render(<PrivateMedia getToken={getToken} />);
    choosePhoto();
    fireEvent.submit(screen.getByRole("form"));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const options = fetch.mock.calls[0]![1] as RequestInit;
    fireEvent.change(screen.getByLabelText(/Photo JPEG/), { target: { files: [] } });
    expect(options.signal?.aborted).toBe(true);
    finish(new Response(JSON.stringify(staged), { status: 201 }));
    await waitFor(() => expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole("img")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("requires a real successful response and never retries or retains media after failure", async () => {
    const fetch = setup();
    fetch.mockReset().mockResolvedValue(new Response("unavailable", { status: 503 }));
    render(<PrivateMedia getToken={getToken} />);
    choosePhoto();
    fireEvent.submit(screen.getByRole("form"));
    expect((await screen.findByRole("alert")).textContent).toContain("Aucune livraison confirmée");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    fireEvent.submit(screen.getByRole("form"));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("clears preview and refuses a draft authorization failure or unsupported client file", async () => {
    const fetch = setup();
    fetch.mockReset().mockResolvedValueOnce(new Response(JSON.stringify(staged), { status: 201 }))
      .mockResolvedValueOnce(new Response("expired", { status: 403 }));
    render(<PrivateMedia getToken={getToken} />);
    choosePhoto();
    fireEvent.submit(screen.getByRole("form"));
    expect((await screen.findByRole("alert")).textContent).toContain("Aperçu privé indisponible");
    expect(screen.getByRole("status").textContent).toContain("Dépôt privé confirmé.");
    fireEvent.submit(screen.getByRole("form"));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("img")).toBeNull();
    choosePhoto("image/svg+xml");
    fireEvent.submit(screen.getByRole("form"));
    expect((await screen.findByRole("alert")).textContent).toContain("5 Mio maximum");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
