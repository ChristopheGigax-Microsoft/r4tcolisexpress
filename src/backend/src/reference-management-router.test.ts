import express, { type ErrorRequestHandler } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createReferenceManagementRouter } from "./reference-management-router.js";
import type { ReferenceManagementService } from "./reference-management.js";

const version = "A".repeat(64);
const body = { registration: "FAKE-001", name: null, warehouseId: null };
const resource = { kind: "trucks" as const, id: 3, version, ...body };

/** Reproduces only the parent's trusted-local principal and generic failure boundary. */
function fixture(verified = true) {
  const service: ReferenceManagementService = {
    current: vi.fn().mockResolvedValue(resource),
    update: vi.fn().mockResolvedValue({ outcome: "updated", resource }),
  };
  const app = express();
  app.use((_request, response, next) => {
    response.locals.requestId = "reference-test-request";
    next();
  });
  if (verified) app.use((_request, response, next) => {
    response.locals.principal = { roles: ["Operations"], tenantId: "00000000-0000-4000-8000-000000000001",
      objectId: "00000000-0000-4000-8000-000000000002" };
    next();
  });
  app.use("/api/operations", createReferenceManagementRouter(service));
  const errors: ErrorRequestHandler = (_error, _request, response, _next) => {
    response.status(503).json({ error: "unavailable" });
  };
  app.use(errors);
  return { app, service };
}
const path = "/api/operations/management/trucks/3";

describe("reference management HTTP boundary", () => {
  it("fails closed without a verified Operations principal, even with a bearer header", async () => {
    const { app, service } = fixture(false);
    await request(app).get(path).set("Authorization", "Bearer unverified").expect(403);
    await request(app).put(path).set("If-Match", `"${version}"`).send(body).expect(403);
    expect(service.current).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
  });

  it("returns a versioned resource with no-store and strong ETag", async () => {
    const { app, service } = fixture();
    const response = await request(app).get(path).expect(200);
    expect(response.body).toEqual(resource);
    expect(response.headers.etag).toBe(`"${version}"`);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(service.current).toHaveBeenCalledWith("trucks", 3);
  });

  it.each(["tours/3", "trucks/0", "trucks/-1", "trucks/2.5", "trucks/2147483648", "trucks/1e2"])(
    "rejects invalid selection %s before service calls", async (selection) => {
      const { app, service } = fixture();
      await request(app).get(`/api/operations/management/${selection}`).expect(400);
      await request(app).put(`/api/operations/management/${selection}`).send(body).expect(400);
      expect(service.current).not.toHaveBeenCalled();
      expect(service.update).not.toHaveBeenCalled();
    },
  );

  it("requires a single strong If-Match, validates strict fields and invokes a typed command", async () => {
    const { app, service } = fixture();
    await request(app).put(path).send(body).expect(428);
    for (const match of ["*", `W/"${version}"`, version, `"${version}", "${version}"`]) {
      await request(app).put(path).set("If-Match", match).send(body).expect(400);
    }
    for (const invalid of [{ ...body, active: true }, { ...body, registration: "" },
      { ...body, warehouseId: "3" }, { registration: "FAKE-001" }]) {
      await request(app).put(path).set("If-Match", `"${version}"`).send(invalid).expect(400);
    }
    expect(service.update).not.toHaveBeenCalled();
    await request(app).put(path).set("If-Match", `"${version}"`).send(body).expect(200);
    expect(service.update).toHaveBeenCalledExactlyOnceWith(3, version, { kind: "trucks", ...body });
  });

  it.each([
    ["not_found", 404, /Fiche introuvable/], ["conflict", 412, /Relisez la fiche/],
    ["warehouse_missing", 409, /Entrepôt de rattachement introuvable/],
    ["resource_busy", 409, /Vérifiez son planning/],
  ] as const)("maps %s to %s", async (outcome, status, message) => {
    const { app, service } = fixture();
    vi.mocked(service.update).mockResolvedValue({ outcome });
    const response = await request(app).put(path).set("If-Match", `"${version}"`).send(body).expect(status);
    expect(response.body).toEqual({ error: { code: outcome.toUpperCase(),
      message: expect.stringMatching(message),
      requestId: "reference-test-request" } });
  });

  it("returns 404 on an absent read and lets SQL errors reach the parent without disclosure", async () => {
    const { app, service } = fixture();
    vi.mocked(service.current).mockResolvedValue(null);
    await request(app).get(path).expect(404);
    vi.mocked(service.update).mockRejectedValue(new Error("private SQL details"));
    const response = await request(app).put(path).set("If-Match", `"${version}"`).send(body).expect(503);
    expect(response.text).not.toContain("private");
  });
});
