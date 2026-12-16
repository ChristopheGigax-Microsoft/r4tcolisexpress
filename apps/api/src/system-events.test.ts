import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { createSystemEventsRouter } from "./system-events.js";
import type { CockpitReader } from "./repository.js";

const uuid = "00000000-0000-4000-8000-000000000001";
const actor = { tenantId: uuid, objectId: uuid, roles: ["Operations"] };
const path = "/api/operations/system-events";
function fixture(key: string | undefined = "test-key", upstream = vi.fn<typeof fetch>()) {
  const reader: CockpitReader = {
    ping: vi.fn(), publicTracking: vi.fn(), parcels: vi.fn(), senders: vi.fn(),
    sender: vi.fn(), history: vi.fn(), catalog: vi.fn(), tourStops: vi.fn(),
  };
  const verifyToken = vi.fn().mockResolvedValue(actor);
  const database = { query: vi.fn().mockResolvedValue([]) };
  const app = createApp({
    reader, verifyToken, auth: { tenantId: uuid, clientId: uuid, audience: uuid, requiredScope: "Cockpit.Access" },
    commands: { current: vi.fn(), moveToTransit: vi.fn() },
    planning: { ensureTour: vi.fn(), ensureStop: vi.fn() },
    operationsRouters: [createSystemEventsRouter(key, database, upstream)],
  });
  return { app, upstream, verifyToken, database };
}

describe("system events", () => {
  it("restricts SQL assistance contacts to Operations without contacting the organizer", async () => {
    const f = fixture();
    await request(f.app).get(`${path}/assistance`).expect(401);
    f.verifyToken.mockResolvedValueOnce({ ...actor, roles: ["Driver"] });
    await request(f.app).get(`${path}/assistance`).set("Authorization", "Bearer employee").expect(403);
    expect(f.database.query).not.toHaveBeenCalled();
    expect(f.upstream).not.toHaveBeenCalled();
  });

  it("returns two randomly selected active SQL drivers with explicit simulated proximity", async () => {
    const f = fixture();
    const drivers = [
      { id: "9007199254740993", firstName: "Alice", lastName: "Test", phone: "01 99 00 00 01" },
      { id: "2", firstName: "Bob", lastName: "Test", phone: null },
    ];
    f.database.query.mockResolvedValueOnce(drivers);
    const result = await request(f.app).get(`${path}/assistance`)
      .set("Authorization", "Bearer employee").expect(200);
    expect(result.body).toMatchObject({ simulated: true, driver: drivers[0], nearbyDriver: drivers[1] });
    expect(result.body.distanceKm).toBeGreaterThanOrEqual(2);
    expect(result.body.distanceKm).toBeLessThanOrEqual(15);
    expect(result.body.travelMinutes).toBeGreaterThanOrEqual(5);
    expect(result.body.travelMinutes).toBeLessThanOrEqual(30);
    expect(f.database.query).toHaveBeenCalledWith(expect.stringMatching(/TOP \(2\)[\s\S]*WHERE C07 = 1 ORDER BY NEWID/));
    expect(f.upstream).not.toHaveBeenCalled();
    expect(result.headers["cache-control"]).toContain("no-store");
  });

  it("does not invent missing contacts or replace SQL failures with simulated drivers", async () => {
    const f = fixture();
    const driver = { id: "1", firstName: "Alice", lastName: "Test", phone: null };
    for (const drivers of [[], [driver]]) {
      f.database.query.mockResolvedValueOnce(drivers);
      const result = await request(f.app).get(`${path}/assistance`)
        .set("Authorization", "Bearer employee").expect(200);
      expect(result.body.driver).toEqual(drivers[0] ?? null);
      expect(result.body.nearbyDriver).toBeNull();
      expect(result.body.distanceKm).toBeNull();
      expect(result.body.travelMinutes).toBeNull();
    }
    f.database.query.mockRejectedValueOnce(new Error("SQL private details"));
    const result = await request(f.app).get(`${path}/assistance`)
      .set("Authorization", "Bearer employee").expect(503);
    expect(JSON.stringify(result.body)).not.toContain("SQL private details");
    expect(result.body.driver).toBeUndefined();
  });

  it("only calls the organizer after validating the Operations role", async () => {
    const f = fixture();
    await request(f.app).get(path).expect(401);
    f.verifyToken.mockResolvedValueOnce({ ...actor, roles: ["Driver"] });
    await request(f.app).get(path).set("Authorization", "Bearer employee").expect(403);
    expect(f.upstream).not.toHaveBeenCalled();
  });

  it("returns the documented fields while keeping the key server-side", async () => {
    const f = fixture();
    f.upstream.mockResolvedValueOnce(new Response(JSON.stringify([
      { name: "Retard", date: "2026-12-16T08:00:00Z", description: "Route fermée", extra: "ignored" }, {},
    ])));
    const result = await request(f.app).get(path).set("Authorization", "Bearer employee").expect(200);
    expect(result.body.items).toEqual([{ name: "Retard", date: "2026-12-16T08:00:00Z", description: "Route fermée" }, {}]);
    expect(result.body.checkedAt).toEqual(expect.any(String));
    expect(JSON.stringify(result.body)).not.toContain("test-key");
    expect(f.upstream).toHaveBeenCalledWith(
      "https://func-dev-fc-r4t-clxp-9a80.azurewebsites.net/api/events",
      expect.objectContaining({ headers: { "x-functions-key": "test-key", Accept: "application/json" }, redirect: "error" }),
    );
    expect(result.headers["cache-control"]).toContain("no-store");
  });

  it("reports missing configuration, refused access, outages and invalid data without leaking details", async () => {
    const missing = fixture("");
    const notConfigured = await request(missing.app).get(path).set("Authorization", "Bearer employee").expect(503);
    expect(notConfigured.body.error.code).toBe("EVENTS_NOT_CONFIGURED");
    expect(missing.upstream).not.toHaveBeenCalled();
    const f = fixture();
    f.upstream.mockResolvedValueOnce(new Response("test-key details", { status: 401 }))
      .mockRejectedValueOnce(new Error("test-key network details"))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ date: 42, description: "test-key" }])))
      .mockResolvedValueOnce(new Response("x".repeat(1_048_577)));
    for (const [status, code] of [[503, "EVENTS_ACCESS_REFUSED"], [503, "EVENTS_UNAVAILABLE"],
      [502, "EVENTS_INVALID_RESPONSE"], [502, "EVENTS_INVALID_RESPONSE"]] as const) {
      const result = await request(f.app).get(path).set("Authorization", "Bearer employee").expect(status);
      expect(result.body.error.code).toBe(code);
      expect(JSON.stringify(result.body)).not.toContain("test-key");
    }
  });

  it("limits repeated consultations globally", async () => {
    const f = fixture();
    f.upstream.mockResolvedValue(new Response("[]"));
    for (let i = 0; i < 6; i++) {
      f.upstream.mockResolvedValueOnce(new Response("[]"));
      await request(f.app).get(path).set("Authorization", "Bearer employee").expect(200);
    }
    await request(f.app).get(path).set("Authorization", "Bearer employee").expect(429);
    expect(f.upstream).toHaveBeenCalledTimes(6);
  });
});
