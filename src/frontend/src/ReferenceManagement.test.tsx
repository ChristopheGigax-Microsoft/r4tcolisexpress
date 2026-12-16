// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferenceManagement } from "./ReferenceManagement";

const sender = { kind: "senders", id: 7, version: "A".repeat(64), name: "Entreprise fictive",
  address: "Rue fictive", postalCode: "00000", city: "Ville fictive", country: "France", phone: null, email: null };
const getToken = async () => "test-only";
function response(value: unknown, status = 200) { return new Response(JSON.stringify(value), { status }); }
async function load() {
  fireEvent.change(screen.getByLabelText("Identifiant de la fiche"), { target: { value: "7" } });
  fireEvent.click(screen.getByRole("button", { name: "Lire la fiche" }));
  await waitFor(() => expect((screen.getByLabelText("Nom") as HTMLInputElement).value).toBe(sender.name));
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("reference editor server confirmation", () => {
  it("gates fields on read and prevents duplicate writes until server confirmation", async () => {
    let resolve: ((response: Response) => void) | undefined;
    const pending = new Promise<Response>((done) => { resolve = done; });
    const fetch = vi.fn().mockResolvedValueOnce(response(sender)).mockReturnValueOnce(pending);
    vi.stubGlobal("fetch", fetch);
    render(<ReferenceManagement getToken={getToken} />);
    expect(screen.getByRole("group").hasAttribute("disabled")).toBe(true);
    await load();
    fireEvent.change(screen.getByLabelText("Nom"), { target: { value: "Nom modifié" } });
    const form = screen.getByRole("form", { name: "Modification du référentiel" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Modification confirmée par le serveur.")).toBeNull();
    expect(fetch).toHaveBeenLastCalledWith("/api/operations/management/senders/7", expect.objectContaining({
      method: "PUT", headers: { Authorization: "Bearer test-only", "Content-Type": "application/json",
        "If-Match": `"${sender.version}"` },
      body: JSON.stringify({ name: "Nom modifié", address: sender.address, postalCode: sender.postalCode,
        city: sender.city, country: sender.country, phone: null, email: null }),
    }));
    resolve?.(response({ ...sender, name: "Nom modifié", version: "B".repeat(64) }));
    await screen.findByText("Modification confirmée par le serveur.");
    expect(screen.getByRole("group").hasAttribute("disabled")).toBe(false);
  });

  it.each(["stale", "network", "invalid"] as const)(
    "requires a fresh read and hides private fields after an uncertain %s write", async (failure) => {
      const fetch = vi.fn().mockResolvedValueOnce(response(sender));
      if (failure === "network") fetch.mockRejectedValueOnce(new Error("private failure"));
      else if (failure === "stale") fetch.mockResolvedValueOnce(response({ error: "conflict" }, 412));
      else fetch.mockResolvedValueOnce(response({ ...sender, secret: "unexpected" }));
      fetch.mockResolvedValueOnce(response(sender));
      vi.stubGlobal("fetch", fetch);
      render(<ReferenceManagement getToken={getToken} />);
      await load();
      fireEvent.submit(screen.getByRole("form"));
      expect((await screen.findByRole("alert")).textContent).toContain("Relisez la fiche");
      expect((screen.getByLabelText("Nom") as HTMLInputElement).value).toBe("");
      expect(screen.getByRole("group").hasAttribute("disabled")).toBe(true);
      fireEvent.submit(screen.getByRole("form"));
      expect(fetch).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole("button", { name: "Lire la fiche" }));
      await waitFor(() => expect(screen.getByRole("group").hasAttribute("disabled")).toBe(false));
    },
  );

  it("clears private details on selection changes and ignores delayed reads from the old selection", async () => {
    let resolve: ((response: Response) => void) | undefined;
    const pending = new Promise<Response>((done) => { resolve = done; });
    const fetch = vi.fn().mockResolvedValueOnce(response(sender)).mockReturnValueOnce(pending);
    vi.stubGlobal("fetch", fetch);
    render(<ReferenceManagement getToken={getToken} />);
    await load();
    fireEvent.click(screen.getByRole("button", { name: "Lire la fiche" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    fireEvent.change(screen.getByLabelText("Type de fiche"), { target: { value: "drivers" } });
    expect((screen.getByLabelText("Nom") as HTMLInputElement).value).toBe("");
    resolve?.(response(sender));
    await waitFor(() => expect(screen.getByLabelText("Prénom")).toBeTruthy());
    expect((screen.getByLabelText("Nom") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("group").hasAttribute("disabled")).toBe(true);
  });

  it("clears the previous fiche when a replacement read fails", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(response(sender)).mockResolvedValueOnce(response({}, 503));
    vi.stubGlobal("fetch", fetch);
    render(<ReferenceManagement getToken={getToken} />);
    await load();
    fireEvent.click(screen.getByRole("button", { name: "Lire la fiche" }));
    await screen.findByRole("alert");
    expect((screen.getByLabelText("Nom") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("group").hasAttribute("disabled")).toBe(true);
  });

  it("explains an explicit occupied-resource refusal without discarding the form", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(response(sender)).mockResolvedValueOnce(response({
      error: { code: "RESOURCE_BUSY", message: "Vérifiez le planning.", requestId: "test-request" },
    }, 409));
    vi.stubGlobal("fetch", fetch);
    render(<ReferenceManagement getToken={getToken} />);
    await load();
    fireEvent.submit(screen.getByRole("form"));
    expect((await screen.findByRole("alert")).textContent).toContain("Vérifiez le planning.");
    expect(screen.getByRole("group").hasAttribute("disabled")).toBe(false);
  });
});
