import request from "supertest";
import { Router } from "express";
import { describe, expect, it, vi } from "vitest";
import { createApp as createApplication, type AppDependencies } from "./app.js";
import type { CockpitReader } from "./repository.js";
import { AuthenticationUnavailableError, type Principal } from "./authentication.js";
import { createParcelAttentionRouter } from "./parcel-attention.js";

const uuid = "00000000-0000-4000-8000-000000000001";
const auth = {
  tenantId: uuid, clientId: uuid, audience: uuid, requiredScope: "Cockpit.Access",
};
const version = "A".repeat(64);
const parcel = {
  id: 8, trackingNumber: uuid, state: "EnTransit" as const, senderId: 7,
  warehouseId: 3, truckId: null, version,
};

function createApp(dependencies: Omit<AppDependencies, "commands" | "planning"> &
  Partial<Pick<AppDependencies, "commands" | "planning">>) {
  return createApplication({
    planning: {
      ensureTour: vi.fn().mockResolvedValue({ outcome: "created", id: 3 }),
      ensureStop: vi.fn().mockResolvedValue({ outcome: "created", id: 7 }),
    },
    commands: {
      current: vi.fn().mockResolvedValue(parcel),
      moveToTransit: vi.fn().mockResolvedValue({ outcome: "updated", parcel }),
    },
    ...dependencies,
  });
}

function fixture() {
  const reader: CockpitReader = {
    ping: vi.fn().mockResolvedValue(undefined),
    publicTracking: vi.fn().mockResolvedValue(null),
    parcels: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 }),
    senders: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 }),
    sender: vi.fn().mockResolvedValue(null),
    history: vi.fn().mockResolvedValue([]),
    catalog: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 }),
    tourStops: vi.fn().mockResolvedValue([]),
  };
  const principal: Principal = { objectId: uuid, tenantId: uuid, roles: ["Operations"] };
  const verifyToken = vi.fn().mockResolvedValue(principal);
  return { reader, verifyToken };
}

describe("HTTP trust boundaries", () => {
  it("protects the real attention route before querying SQL", async () => {
    const { reader, verifyToken } = fixture();
    const query = vi.fn().mockResolvedValue([{ checkedAt: new Date("2026-12-15T12:00:00Z"),
      total: 0, id: null }]);
    const app = createApp({ reader, auth, verifyToken, operationsRouters: [createParcelAttentionRouter({ query })] });
    const path = "/api/operations/attention/parcels?hours=24";
    await request(app).get(path).expect(401);
    verifyToken.mockResolvedValueOnce({ objectId: uuid, tenantId: uuid, roles: ["Driver"] });
    await request(app).get(path).set("Authorization", "Bearer driver").expect(403);
    expect(query).not.toHaveBeenCalled();
    await request(app).get(path).set("Authorization", "Bearer valid").expect(200);
    expect(query).toHaveBeenCalledTimes(1);
    query.mockResolvedValueOnce([{ checkedAt: "invalid", total: 0, id: null }]);
    await request(app).get(path).set("Authorization", "Bearer valid").expect(503);
  });

  it("applies the same Operations policy before extension routers", async () => {
    const { reader, verifyToken } = fixture();
    const entered = vi.fn();
    const router = Router();
    router.put("/extension-test", (_request, response) => { entered(); response.json({ confirmed: true }); });
    const app = createApp({ reader, auth, verifyToken, operationsRouters: [router] });
    expect((await request(app).put("/api/operations/extension-test")).status).toBe(401);
    verifyToken.mockResolvedValueOnce({ objectId: uuid, tenantId: uuid, roles: ["Driver"] });
    expect((await request(app).put("/api/operations/extension-test").set("Authorization", "Bearer other")).status).toBe(403);
    expect(entered).not.toHaveBeenCalled();
    expect((await request(app).put("/api/operations/extension-test").set("Authorization", "Bearer valid")).status).toBe(200);
    expect(entered).toHaveBeenCalledTimes(1);
  });

  it("authorizes planning before writes and normalizes explicit timezone instants", async () => {
    const { reader, verifyToken } = fixture();
    const planning = { ensureTour: vi.fn().mockResolvedValue({ outcome: "created", id: 5 }),
      ensureStop: vi.fn() };
    const app = createApp({ reader, auth, verifyToken, planning });
    const input = { driverId: 2, truckId: 3,
      plannedStart: "2026-12-18T08:00:00+01:00", plannedEnd: "2026-12-18T09:00:00+01:00" };
    const path = "/api/operations/planned-tours";
    expect((await request(app).put(path).send(input)).status).toBe(401);
    verifyToken.mockResolvedValueOnce({ objectId: uuid, tenantId: uuid, roles: ["Driver"] });
    expect((await request(app).put(path).set("Authorization", "Bearer driver").send(input)).status).toBe(403);
    expect(planning.ensureTour).not.toHaveBeenCalled();
    expect((await request(app).put(path).set("Authorization", "Bearer valid").send(input)).status).toBe(201);
    expect(planning.ensureTour).toHaveBeenCalledWith({ ...input,
      plannedStart: "2026-12-18T07:00:00.000Z", plannedEnd: "2026-12-18T08:00:00.000Z" });
    planning.ensureTour.mockResolvedValueOnce({ outcome: "existing", id: 5 });
    expect((await request(app).put(path).set("Authorization", "Bearer valid").send(input)).status).toBe(200);
  });

  it("rejects ambiguous/empty windows, invalid identities and unrequested planning fields", async () => {
    const { reader, verifyToken } = fixture();
    const planning = { ensureTour: vi.fn(), ensureStop: vi.fn() };
    const app = createApp({ reader, auth, verifyToken, planning });
    const input = { driverId: 2, truckId: 3,
      plannedStart: "2026-12-18T07:00:00Z", plannedEnd: "2026-12-18T08:00:00Z" };
    for (const change of [
      { plannedStart: "2026-12-18T07:00:00" }, { plannedEnd: input.plannedStart },
      { plannedEnd: "2026-12-18T06:00:00Z" }, { driverId: 0 }, { truckId: "3" },
      { capacityApproved: true }, { plannedStart: "0000-01-01T00:00:00Z" },
    ]) {
      expect((await request(app).put("/api/operations/planned-tours")
        .set("Authorization", "Bearer valid").send({ ...input, ...change })).status).toBe(400);
    }
    expect(planning.ensureTour).not.toHaveBeenCalled();
  });

  it("reports planning conflicts, missing resources and SQL errors explicitly", async () => {
    const { reader, verifyToken } = fixture();
    const planning = { ensureTour: vi.fn(), ensureStop: vi.fn() };
    const app = createApp({ reader, auth, verifyToken, planning });
    for (const [outcome, status] of [
      ["driver_missing", 404], ["driver_inactive", 409], ["truck_missing", 404], ["resource_busy", 409],
    ] as const) {
      planning.ensureTour.mockResolvedValueOnce({ outcome });
      expect((await request(app).put("/api/operations/planned-tours").set("Authorization", "Bearer valid")
        .send({ driverId: 2, truckId: 3, plannedStart: "2026-12-18T07:00:00Z",
          plannedEnd: "2026-12-18T08:00:00Z" })).status).toBe(status);
    }
    for (const [outcome, status] of [
      ["tour_missing", 404], ["not_planned", 409], ["stop_occupied", 409], ["existing", 200],
    ] as const) {
      planning.ensureStop.mockResolvedValueOnce({ outcome, id: 4 });
      expect((await request(app).put("/api/operations/tours/3/stops/1").set("Authorization", "Bearer valid")
        .send({ type: "Livraison", address: "Adresse fictive", postalCode: "00000",
          city: "Ville fictive", country: "France" })).status).toBe(status);
    }
    planning.ensureTour.mockRejectedValueOnce(new Error("SQL private address"));
    const failed = await request(app).put("/api/operations/planned-tours").set("Authorization", "Bearer valid")
      .send({ driverId: 2, truckId: 3, plannedStart: "2026-12-18T07:00:00Z",
        plannedEnd: "2026-12-18T08:00:00Z" });
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toContain("private");
  });

  it("protects and validates new stop slots without accepting actual progress or parcel assignments", async () => {
    const { reader, verifyToken } = fixture();
    const planning = { ensureTour: vi.fn(), ensureStop: vi.fn().mockResolvedValue({ outcome: "created", id: 6 }) };
    const app = createApp({ reader, auth, verifyToken, planning });
    const input = { type: "Livraison", address: " Adresse fictive ", postalCode: "00000",
      city: "Ville fictive", country: "France" };
    expect((await request(app).put("/api/operations/tours/3/stops/1").send(input)).status).toBe(401);
    for (const change of [{ type: "Depose" }, { address: " " }, { actualArrival: "2026-12-18" }]) {
      expect((await request(app).put("/api/operations/tours/3/stops/1").set("Authorization", "Bearer valid")
        .send({ ...input, ...change })).status).toBe(400);
    }
    expect((await request(app).put("/api/operations/tours/3/stops/0").set("Authorization", "Bearer valid")
      .send(input)).status).toBe(400);
    expect(planning.ensureStop).not.toHaveBeenCalled();
    expect((await request(app).put("/api/operations/tours/3/stops/1").set("Authorization", "Bearer valid")
      .send(input)).status).toBe(201);
    expect(planning.ensureStop).toHaveBeenCalledWith(3, 1, { ...input, address: "Adresse fictive" });
  });

  it("protects the existing catalog and distinguishes empty tours from missing tours", async () => {
    const { reader, verifyToken } = fixture();
    const app = createApp({ reader, auth, verifyToken });
    expect((await request(app).get("/api/operations/catalog/drivers")).status).toBe(401);
    expect(reader.catalog).not.toHaveBeenCalled();
    expect((await request(app).get("/api/operations/catalog/trucks?page=2")
      .set("Authorization", "Bearer valid")).status).toBe(200);
    expect(reader.catalog).toHaveBeenCalledWith("trucks", { page: 2, pageSize: 25 });
    expect((await request(app).get("/api/operations/catalog/Commands")
      .set("Authorization", "Bearer valid")).status).toBe(400);
    expect((await request(app).get("/api/operations/tours/3/stops")
      .set("Authorization", "Bearer valid")).body).toEqual({ items: [] });
    vi.mocked(reader.tourStops).mockResolvedValue(null);
    expect((await request(app).get("/api/operations/tours/99/stops")
      .set("Authorization", "Bearer valid")).status).toBe(404);
    verifyToken.mockResolvedValueOnce({ objectId: uuid, tenantId: uuid, roles: ["Driver"] });
    expect((await request(app).get("/api/operations/tours/3/stops")
      .set("Authorization", "Bearer driver")).status).toBe(403);
  });

  it("requires a fresh conditional request and a reason before a transit command", async () => {
    const { reader, verifyToken } = fixture();
    const commands = { current: vi.fn().mockResolvedValue(parcel),
      moveToTransit: vi.fn().mockResolvedValue({ outcome: "updated", parcel }) };
    const app = createApp({ reader, commands, auth, verifyToken });
    const path = `/api/operations/parcels/${uuid}`;
    const detail = await request(app).get(path).set("Authorization", "Bearer valid");
    expect(detail.headers.etag).toBe(`"${version}"`);
    expect((await request(app).put(`${path}/transit`).send({ reason: "Pris en charge" })).status).toBe(401);
    expect((await request(app).put(`${path}/transit`).set("Authorization", "Bearer valid")
      .send({ reason: "Pris en charge" })).status).toBe(428);
    expect((await request(app).put(`${path}/transit`).set("Authorization", "Bearer valid")
      .set("If-Match", "*").send({ reason: "Pris en charge" })).status).toBe(400);
    expect((await request(app).put(`${path}/transit`).set("Authorization", "Bearer valid")
      .set("If-Match", `"${version}"`).send({ reason: "Pris en charge", state: "Livre" })).status).toBe(400);
    expect(commands.moveToTransit).not.toHaveBeenCalled();
    const result = await request(app).put(`${path}/transit`).set("Authorization", "Bearer valid")
      .set("If-Match", `"${version}"`).send({ reason: "Pris en charge" });
    expect(result.status).toBe(200);
    expect(commands.moveToTransit).toHaveBeenCalledWith({
      trackingNumber: uuid, expectedVersion: version, reason: "Pris en charge",
      actor: { tenantId: uuid, objectId: uuid, requestId: result.headers["x-request-id"] },
    });
  });

  it("returns explicit conflicts, refused transitions and SQL failure without a false success", async () => {
    const { reader, verifyToken } = fixture();
    const commands = { current: vi.fn().mockResolvedValue(null), moveToTransit: vi.fn() };
    const app = createApp({ reader, commands, auth, verifyToken });
    const path = `/api/operations/parcels/${uuid}`;
    expect((await request(app).get(path).set("Authorization", "Bearer valid")).status).toBe(404);
    for (const [outcome, status] of [["conflict", 412], ["transition_refused", 409], ["not_found", 404]] as const) {
      commands.moveToTransit.mockResolvedValueOnce({ outcome });
      expect((await request(app).put(`${path}/transit`).set("Authorization", "Bearer valid")
        .set("If-Match", `"${version}"`).send({ reason: "Pris en charge" })).status).toBe(status);
    }
    commands.moveToTransit.mockRejectedValueOnce(new Error("SQL private details"));
    const failed = await request(app).put(`${path}/transit`).set("Authorization", "Bearer valid")
      .set("If-Match", `"${version}"`).send({ reason: "Pris en charge" });
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toContain("private");
  });

  it("fails closed without Entra even if a bearer token is supplied", async () => {
    const { reader } = fixture();
    const app = createApp({ reader, auth: null, verifyToken: null });
    const response = await request(app).get("/api/operations/senders").set("Authorization", "Bearer arbitrary");
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("AUTH_NOT_CONFIGURED");
    expect(reader.senders).not.toHaveBeenCalled();
  });

  it("rejects missing, invalid and wrong-role tokens before reading operations data", async () => {
    const { reader, verifyToken } = fixture();
    const app = createApp({ reader, auth, verifyToken });
    expect((await request(app).get("/api/operations/parcels")).status).toBe(401);
    verifyToken.mockRejectedValueOnce(new Error("invalid"));
    expect((await request(app).get("/api/operations/parcels")
      .set("Authorization", "Bearer invalid")).status).toBe(401);
    verifyToken.mockResolvedValueOnce({ objectId: uuid, tenantId: uuid, roles: ["Driver"] });
    expect((await request(app).get("/api/operations/parcels")
      .set("Authorization", "Bearer driver")).status).toBe(403);
    expect(reader.parcels).not.toHaveBeenCalled();
  });

  it("allows authenticated operations and validates page, state and query shape", async () => {
    const { reader, verifyToken } = fixture();
    const app = createApp({ reader, auth, verifyToken });
    const response = await request(app).get(`/api/operations/parcels?trackingNumber=${uuid}&state=Perdu`)
      .set("Authorization", "Bearer valid");
    expect(response.status).toBe(200);
    expect(reader.parcels).toHaveBeenCalledWith({
      trackingNumber: uuid, state: "Perdu", page: 1, pageSize: 25,
    });

    for (const query of ["page=0", "pageSize=1000", "state=Depose", "trackingNumber=bad", "name[x]=bad"]) {
      expect((await request(app).get(`/api/operations/parcels?${query}`)
        .set("Authorization", "Bearer valid")).status).toBe(400);
    }
  });

  it("uses validated Entra roles without a supplementary SQL identity registry", async () => {
    const { reader, verifyToken } = fixture();
    const app = createApp({ reader, auth, verifyToken });
    expect((await request(app).get("/api/operations/senders")
      .set("Authorization", "Bearer valid")).status).toBe(200);
    verifyToken.mockResolvedValueOnce({ objectId: uuid, tenantId: uuid, roles: [] });
    expect((await request(app).get("/api/operations/senders")
      .set("Authorization", "Bearer valid")).status).toBe(403);
    expect(reader.senders).toHaveBeenCalledTimes(1);
    expect(verifyToken).toHaveBeenCalledTimes(2);
  });

  it("reports identity-provider failure separately from an invalid token", async () => {
    const { reader, verifyToken } = fixture();
    verifyToken.mockRejectedValue(new AuthenticationUnavailableError());
    const response = await request(createApp({ reader, auth, verifyToken }))
      .get("/api/operations/senders").set("Authorization", "Bearer valid");
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("IDENTITY_UNAVAILABLE");
    expect(reader.senders).not.toHaveBeenCalled();
  });

  it("serves protected sender details and their scoped parcel list", async () => {
    const { reader, verifyToken } = fixture();
    const app = createApp({ reader, auth, verifyToken });
    const detail = {
      id: 7, name: "Expéditeur fictif", city: "Lyon", country: "France",
      address: "Adresse fictive", postalCode: "69000", phone: null, email: null,
    };
    vi.mocked(reader.sender).mockResolvedValue(detail);
    const response = await request(app).get("/api/operations/senders/7").set("Authorization", "Bearer valid");
    expect(response.status).toBe(200);
    expect(response.body).toEqual(detail);
    expect(reader.sender).toHaveBeenCalledWith(7);
    expect((await request(app).get("/api/operations/parcels?senderId=7")
      .set("Authorization", "Bearer valid")).status).toBe(200);
    expect(reader.parcels).toHaveBeenCalledWith({ senderId: 7, page: 1, pageSize: 25 });
    vi.mocked(reader.sender).mockResolvedValue(null);
    expect((await request(app).get("/api/operations/senders/99")
      .set("Authorization", "Bearer valid")).status).toBe(404);
    expect((await request(app).get("/api/operations/senders/0")
      .set("Authorization", "Bearer valid")).status).toBe(400);
    expect((await request(app).get("/api/operations/senders/7")).status).toBe(401);
  });

  it("returns 404 only for a valid UUID with no match, and 503 for SQL failure", async () => {
    const { reader } = fixture();
    const app = createApp({ reader, auth: null, verifyToken: null });
    expect((await request(app).get("/api/public/parcels/not-an-uuid")).status).toBe(400);
    expect((await request(app).get(`/api/public/parcels/${uuid}`)).status).toBe(404);
    vi.mocked(reader.publicTracking).mockRejectedValueOnce(new Error("credential and SQL details"));
    const response = await request(app).get(`/api/public/parcels/${uuid}`);
    expect(response.status).toBe(503);
    expect(response.body.error.requestId).toBeTruthy();
    expect(JSON.stringify(response.body)).not.toContain("credential");
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("reports SQL readiness independently of process liveness", async () => {
    const { reader } = fixture();
    vi.mocked(reader.ping).mockRejectedValue(new Error("SQL unavailable"));
    const app = createApp({ reader, auth: null, verifyToken: null });
    expect((await request(app).get("/health/live")).status).toBe(200);
    expect((await request(app).get("/health/ready")).status).toBe(503);
  });
});
