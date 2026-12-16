// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunTour } from "./api";
import { TourSpeech } from "./TourSpeech";

const localVoice = { voiceURI: "local-fr", name: "Français local", lang: "fr-FR",
  localService: true, default: false } satisfies SpeechSynthesisVoice;
const parcel = { trackingNumber: "2a747a07-3aaa-4b5b-8d9a-a5bbd3408632", deliveryStopId: 30,
  collectionStopId: 20, charged: true, unloaded: false, state: "EnLivraison", outcome: null,
  recipientName: "Nom confidentiel", recipientPhone: "0612345678" };
const tour: RunTour = {
  id: 8, truckId: 5, driverId: 4, state: "EnCours", revision: "123",
  stops: [
    { id: 30, order: 3, type: "Livraison", city: "Lille", address: "12 rue de Lille", arrivedAt: null, closedAt: null },
    { id: 20, order: 2, type: "Collecte", city: "Roubaix", address: "4 rue de Roubaix",
      arrivedAt: "2026-12-15T10:00:00Z", closedAt: null },
    { id: 10, order: 1, type: "Entrepot", city: "Arras", address: "Adresse clôturée",
      arrivedAt: "2026-12-15T09:00:00Z", closedAt: "2026-12-15T09:30:00Z" },
  ],
  parcels: [parcel], incidents: [],
};

class MockUtterance {
  lang = "";
  voice: SpeechSynthesisVoice | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly text: string) {}
}

let voices: SpeechSynthesisVoice[];
let events: EventTarget;
let synthesis: {
  getVoices: ReturnType<typeof vi.fn>;
  speak: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
};
const listen = () => fireEvent.click(screen.getByRole("button", { name: "Écouter ma tournée" }));
const utterance = (index = 0) => synthesis.speak.mock.calls[index]![0] as MockUtterance;

beforeEach(() => {
  voices = [localVoice];
  events = new EventTarget();
  synthesis = {
    getVoices: vi.fn(() => voices), speak: vi.fn(), cancel: vi.fn(),
    addEventListener: vi.fn(events.addEventListener.bind(events)),
    removeEventListener: vi.fn(events.removeEventListener.bind(events)),
  };
  vi.stubGlobal("speechSynthesis", synthesis);
  vi.stubGlobal("SpeechSynthesisUtterance", MockUtterance);
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("TourSpeech", () => {
  it("reads only after a click, with a local French voice and no recipient identifiers", () => {
    render(<StrictMode><TourSpeech tour={tour} /></StrictMode>);
    expect(synthesis.speak).not.toHaveBeenCalled();
    expect(synthesis.cancel).not.toHaveBeenCalled();
    listen();
    listen();
    expect(synthesis.speak).toHaveBeenCalledTimes(1);
    expect(utterance().lang).toBe("fr-FR");
    expect(utterance().voice).toBe(localVoice);
    expect(utterance().text).toBe("Votre tournée comprend 2 visites restantes et 1 colis affecté. "
      + "Visite 2. Collecte. 4 rue de Roubaix, Roubaix. 1 colis. "
      + "Visite 3. Livraison. 12 rue de Lille, Lille. 1 colis.");
    for (const secret of [parcel.recipientName, parcel.recipientPhone, parcel.trackingNumber, "Adresse clôturée"]) {
      expect(utterance().text).not.toContain(secret);
    }
    expect(screen.getByRole("status").textContent).toContain("en cours");
    act(() => utterance().onend?.());
    expect(screen.getByRole("status").textContent).toContain("terminée");
  });

  it.each(["speechSynthesis", "SpeechSynthesisUtterance"])("explains browsers missing %s", (feature) => {
    vi.stubGlobal(feature, undefined);
    render(<TourSpeech tour={tour} />);
    listen();
    expect(synthesis.speak).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("indisponible dans ce navigateur");
  });

  it("waits for asynchronous voices without reading automatically or using remote/unknown voices", () => {
    voices = [];
    render(<TourSpeech tour={tour} />);
    expect(screen.getByRole("status").textContent).toContain("aucune voix française locale");
    const { localService: _local, ...unknownVoice } = localVoice;
    voices = [{ ...localVoice, localService: false }, unknownVoice as SpeechSynthesisVoice,
      { ...localVoice, lang: "en-US" }];
    act(() => events.dispatchEvent(new Event("voiceschanged")));
    listen();
    expect(synthesis.speak).not.toHaveBeenCalled();
    voices = [localVoice];
    act(() => events.dispatchEvent(new Event("voiceschanged")));
    expect(synthesis.speak).not.toHaveBeenCalled();
    listen();
    expect(synthesis.speak).toHaveBeenCalledTimes(1);
  });

  it("rechecks the local voice at click time", () => {
    render(<TourSpeech tour={tour} />);
    voices = [{ ...localVoice, localService: false }];
    listen();
    expect(synthesis.speak).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("aucune voix française locale");
  });

  it("prefers local fr-FR and also supports other local French voices without changing the language", () => {
    const canadianVoice = { ...localVoice, voiceURI: "local-ca", lang: "fr-CA" };
    voices = [canadianVoice, localVoice];
    render(<TourSpeech tour={tour} />);
    listen();
    expect(utterance().voice).toBe(localVoice);
    act(() => utterance().onend?.());
    voices = [canadianVoice];
    act(() => events.dispatchEvent(new Event("voiceschanged")));
    listen();
    expect(utterance(1).voice).toBe(canadianVoice);
    expect(utterance(1).lang).toBe("fr-FR");
  });

  it("reads only the summary when no visits remain", () => {
    render(<TourSpeech tour={{ ...tour, stops: tour.stops.filter((stop) => stop.closedAt), parcels: [] }} />);
    listen();
    expect(utterance().text).toBe("Votre tournée comprend 0 visites restantes et 0 colis affectés.");
  });

  it("stops and ignores callbacks from earlier readings", () => {
    render(<TourSpeech tour={tour} />);
    listen();
    const first = utterance();
    fireEvent.click(screen.getByRole("button", { name: "Arrêter la lecture" }));
    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toContain("arrêtée");
    listen();
    act(() => { first.onend?.(); first.onerror?.(); });
    expect(screen.getByRole("status").textContent).toContain("en cours");
    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["tour", { ...tour, id: 9 }],
    ["revision", { ...tour, revision: "124" }],
    ["address", { ...tour, stops: tour.stops.map((stop) => ({ ...stop, address: "Nouvelle adresse" })) }],
    ["parcels", { ...tour, parcels: [] }],
  ])("cancels on %s updates and requires a fresh click", (_label, updated) => {
    const view = render(<TourSpeech tour={tour} />);
    listen();
    const first = utterance();
    view.rerender(<TourSpeech tour={updated} />);
    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    act(() => { first.onend?.(); first.onerror?.(); });
    expect(synthesis.speak).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toContain("Prêt");
    listen();
    expect(synthesis.speak).toHaveBeenCalledTimes(2);
  });

  it("does not interrupt speech for an unchanged data snapshot", () => {
    const view = render(<TourSpeech tour={tour} />);
    listen();
    view.rerender(<TourSpeech tour={{ ...tour, stops: [...tour.stops] }} />);
    expect(synthesis.cancel).not.toHaveBeenCalled();
  });

  it("cancels on unmount and releases voice listeners", () => {
    const view = render(<TourSpeech tour={tour} />);
    listen();
    const first = utterance();
    view.unmount();
    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    expect(synthesis.removeEventListener).toHaveBeenCalledWith("voiceschanged", expect.any(Function));
    act(() => { first.onend?.(); first.onerror?.(); });
    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
  });

  it("cancels when leaving the browser page", () => {
    render(<TourSpeech tour={tour} />);
    listen();
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toContain("arrêtée");
  });

  it.each(["event", "throw"])("reports a speech %s error and allows an explicit retry", (kind) => {
    if (kind === "throw") synthesis.speak.mockImplementationOnce(() => { throw new Error("unavailable"); });
    render(<TourSpeech tour={tour} />);
    listen();
    if (kind === "event") act(() => utterance().onerror?.());
    expect(screen.getByRole("status").textContent).toContain("Erreur de synthèse vocale");
    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    listen();
    expect(synthesis.speak).toHaveBeenCalledTimes(2);
  });
});
