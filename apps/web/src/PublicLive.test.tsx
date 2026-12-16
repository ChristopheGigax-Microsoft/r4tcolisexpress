// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicLive } from "./PublicLive";

class MockEvents extends EventTarget {
  static instances: MockEvents[] = [];
  close = vi.fn();
  onerror: (() => void) | null = null;
  constructor(readonly url: string) { super(); MockEvents.instances.push(this); }
}
const trackingNumber = "2a747a07-3aaa-4b5b-8d9a-a5bbd3408632";
const snapshot = { trackingNumber, state: "EnTransit", lastMilestone: null,
  checkedAt: "2026-12-15T10:00:00.000Z", eta: null, remainingStops: null,
  nextAction: "Attendez.", forecastUnavailableReason: "Non disponible." };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); MockEvents.instances = []; });
describe("live public snapshots", () => {
  it("confirms validated snapshots, marks stalled data stale and closes on unmount", () => {
    vi.useFakeTimers();
    vi.stubGlobal("EventSource", MockEvents);
    const onSnapshot = vi.fn();
    const { unmount } = render(<PublicLive trackingNumber={trackingNumber} onSnapshot={onSnapshot} />);
    const connection = MockEvents.instances[0];
    if (!connection) throw new Error("Missing connection.");
    act(() => connection.dispatchEvent(new MessageEvent("snapshot", { data: JSON.stringify(snapshot) })));
    expect(onSnapshot).toHaveBeenCalledWith(snapshot);
    expect(screen.getByRole("status").textContent).toContain("active");
    act(() => vi.advanceTimersByTime(8001));
    expect(screen.getByRole("status").textContent).toContain("périmée");
    unmount();
    expect(connection.close).toHaveBeenCalled();
  });

  it("rejects a snapshot for a different parcel without replacing the displayed result", () => {
    vi.stubGlobal("EventSource", MockEvents);
    const onSnapshot = vi.fn();
    render(<PublicLive trackingNumber={trackingNumber} onSnapshot={onSnapshot} />);
    const connection = MockEvents.instances[0];
    if (!connection) throw new Error("Missing connection.");
    act(() => connection.dispatchEvent(new MessageEvent("snapshot", {
      data: JSON.stringify({ ...snapshot, trackingNumber: "f7b617e6-d8ce-496d-87a2-bc114da5c0e1" }),
    })));
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(connection.close).toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("invalide");
  });
});
