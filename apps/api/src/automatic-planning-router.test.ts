import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { createAutomaticPlanningRouter } from "./automatic-planning-router.js";
import type { CockpitReader } from "./repository.js";

const uuid = "00000000-0000-4000-8000-000000000001";
const input = { warehouseId: 1, driverIds: [2], truckIds: [3],
  plannedStart: "2026-12-18T07:00:00.000Z", plannedEnd: "2026-12-18T11:00:00.000Z",
  maxStops: 10, travelMinutes: 10, serviceMinutes: 5 };
function fixture() {
  const reader: CockpitReader = {
    ping: vi.fn(), publicTracking: vi.fn(), parcels: vi.fn(), senders: vi.fn(),
    sender: vi.fn(), history: vi.fn(), catalog: vi.fn(), tourStops: vi.fn(),
  };
  const actor = { tenantId: uuid, objectId: uuid, roles: ["Operations"] };
  const verifyToken = vi.fn().mockResolvedValue(actor);
  const service = { preview: vi.fn().mockResolvedValue({ tours: [] }), commit: vi.fn().mockResolvedValue({ tourIds: [10] }) };
  const app = createApp({
    reader, verifyToken, auth: { tenantId: uuid, clientId: uuid, audience: uuid, requiredScope: "Cockpit.Access" },
    commands: { current: vi.fn(), moveToTransit: vi.fn() },
    planning: { ensureTour: vi.fn(), ensureStop: vi.fn() },
    operationsRouters: [createAutomaticPlanningRouter(service)],
  });
  return { app, actor, verifyToken, service };
}
describe("automatic planning HTTP boundary", () => {
  it("requires a server-verified Operations role for both preview and commit", async () => {
    const f = fixture();
    for (const action of ["preview", "commit"]) {
      const path = `/api/operations/automatic-planning/${action}`;
      await request(f.app).post(path).send(input).expect(401);
      f.verifyToken.mockResolvedValueOnce({ ...f.actor, roles: ["Driver"] });
      await request(f.app).post(path).set("Authorization", "Bearer driver").send(input).expect(403);
    }
    expect(f.service.preview).not.toHaveBeenCalled();
    expect(f.service.commit).not.toHaveBeenCalled();
  });
  it("validates strict inputs, invokes a read-only preview and passes the verified identity to commit", async () => {
    const f = fixture();
    const path = "/api/operations/automatic-planning";
    await request(f.app).post(`${path}/preview`).set("Authorization", "Bearer valid")
      .send({ ...input, driverIds: [2, 2] }).expect(400);
    await request(f.app).post(`${path}/preview`).set("Authorization", "Bearer valid")
      .send({ ...input, hidden: true }).expect(400);
    await request(f.app).post(`${path}/preview`).set("Authorization", "Bearer valid").send(input).expect(200);
    expect(f.service.preview).toHaveBeenCalledExactlyOnceWith(input);
    const commit = { input, fingerprint: "a".repeat(64), key: uuid };
    await request(f.app).post(`${path}/commit`).set("Authorization", "Bearer valid").send(commit).expect(200);
    expect(f.service.commit).toHaveBeenCalledWith(f.actor, commit);
    f.service.preview.mockRejectedValueOnce(new Error("SQL detail not for display"));
    const failed = await request(f.app).post(`${path}/preview`).set("Authorization", "Bearer valid").send(input).expect(503);
    expect(JSON.stringify(failed.body)).not.toContain("SQL detail");
  });
});
