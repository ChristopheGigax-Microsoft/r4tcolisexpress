import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import express, { type ErrorRequestHandler } from "express";
import request from "supertest";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrivateMediaVault } from "./private-media.js";
import { createPrivateMediaRouter } from "./private-media-router.js";
import type { Principal } from "./authentication.js";

const tracking = "30000000-0000-4000-8000-000000000001";
const requestId = "50000000-0000-4000-8000-000000000001";
const principal: Principal = { tenantId: "10000000-0000-4000-8000-000000000001",
  objectId: "20000000-0000-4000-8000-000000000001", roles: ["Operations"] };
const roots: string[] = [];

async function fixture(actor: Principal | null = principal) {
  const root = resolve(".private", `router-test-${randomUUID()}`);
  roots.push(root);
  let now = Date.now();
  const vault = await PrivateMediaVault.open(root, () => now);
  const query = vi.fn().mockResolvedValue([{ trackingNumber: tracking }]);
  const app = express();
  app.use((_request, response, next) => {
    response.locals.principal = actor;
    response.locals.requestId = requestId;
    next();
  });
  app.use("/api/operations", createPrivateMediaRouter(vault, { query }));
  const errors: ErrorRequestHandler = (_error, _request, response, _next) => {
    response.status(503).json({ error: { code: "SERVICE_UNAVAILABLE", message: "Service indisponible." } });
  };
  app.use(errors);
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
  return { app, vault, query, bytes, expire: () => { now += 15 * 60_000; } };
}
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true }))); });

describe("private operations media endpoints", () => {
  it("preserves the middleware request ID in domain and body-parser errors", async () => {
    const { app, bytes } = await fixture();
    const domain = await request(app).post("/api/operations/media/parcels/nope")
      .type("image/png").send(bytes).expect(400);
    expect(domain.body.error).toMatchObject({ code: "INVALID_PARCEL", requestId });
    const parser = await request(app).post(`/api/operations/media/parcels/${tracking}`)
      .type("image/png").set("Content-Encoding", "gzip").send(bytes).expect(415);
    expect(parser.body.error).toMatchObject({ code: "MEDIA_REQUEST_INVALID", requestId });
  });

  it("stages only after parcel authorization and serves a header-ticket preview without caching", async () => {
    const { app, query, bytes } = await fixture();
    const result = await request(app).post(`/api/operations/media/parcels/${tracking}`)
      .type("image/png").send(bytes).expect(201);
    expect(result.body).toMatchObject({ outcome: "staged", trackingNumber: tracking });
    expect(JSON.stringify(result.body)).not.toContain("http");
    expect(query).toHaveBeenCalledWith(expect.stringContaining("FROM dbo.Colis"), [
      { name: "trackingNumber", kind: "uuid", value: tracking },
    ]);
    const preview = await request(app).get(`/api/operations/media/drafts/${result.body.id}`)
      .set("X-Media-Ticket", result.body.ticket).expect(200);
    expect(preview.headers["cache-control"]).toBe("no-store");
    expect(preview.headers["content-type"]).toMatch(/^image\/jpeg/);
    expect((await sharp(preview.body).metadata()).exif).toBeUndefined();
    await request(app).get(`/api/operations/media/drafts/${result.body.id}?ticket=${result.body.ticket}`).expect(403);
  });

  it("denies missing operations identity before SQL or image parsing", async () => {
    for (const actor of [null, { ...principal, roles: [] }]) {
      const { app, query } = await fixture(actor);
      await request(app).post(`/api/operations/media/parcels/${tracking}`)
        .type("image/png").send("invalid").expect(actor ? 403 : 401);
      await request(app).get("/api/operations/media/proofs/1").expect(actor ? 403 : 401);
      expect(query).not.toHaveBeenCalled();
    }
  });

  it("rejects invalid UUIDs, missing parcels, deceptive bytes, size and unsupported encoding", async () => {
    const { app, query, bytes } = await fixture();
    await request(app).post("/api/operations/media/parcels/nope").type("image/png").send(bytes).expect(400);
    query.mockResolvedValueOnce([]);
    await request(app).post(`/api/operations/media/parcels/${tracking}`).type("image/png").send(bytes).expect(404);
    await request(app).post(`/api/operations/media/parcels/${tracking}`).type("image/jpeg").send(bytes).expect(415);
    await request(app).post(`/api/operations/media/parcels/${tracking}`).type("image/png")
      .send(Buffer.alloc(5 * 1024 * 1024 + 1)).expect(413);
    await request(app).post(`/api/operations/media/parcels/${tracking}`).type("image/png")
      .set("Content-Encoding", "gzip").send(bytes).expect(415);
  });

  it("denies foreign, forged, expired and wrong-draft tickets before SQL", async () => {
    const { app, vault, bytes, query, expire } = await fixture();
    const own = await vault.stage(bytes, "image/png", principal, tracking);
    const foreign = await vault.stage(bytes, "image/png", { ...principal, objectId: tracking }, tracking);
    for (const [id, ticket] of [[own.id, `${own.ticket}A`], [own.id, foreign.ticket],
      [randomUUID(), own.ticket], [own.id, ""]]) {
      await request(app).get(`/api/operations/media/drafts/${id}`).set("X-Media-Ticket", ticket!).expect(403);
    }
    expire();
    await request(app).get(`/api/operations/media/drafts/${own.id}`).set("X-Media-Ticket", own.ticket).expect(403);
    expect(query).not.toHaveBeenCalled();
  });

  it("resolves the complete existing proof relation and refuses legacy paths and absent photos", async () => {
    const { app, vault, query, bytes } = await fixture({ ...principal, roles: ["Operations", "ProofReader"] });
    const staged = await vault.stage(bytes, "image/png", principal, tracking);
    query.mockResolvedValueOnce([{ reference: staged.reference, trackingNumber: tracking }]);
    await request(app).get("/api/operations/media/proofs/7").expect(200);
    const sql = query.mock.calls[0]![0];
    for (const fragment of ["p.C33 AS reference", "p.TentativeLivraisonId", "tl.ColisTourneeId", "ct.ColisId"]) {
      expect(sql).toContain(fragment);
    }
    expect(sql).not.toMatch(/INSERT|UPDATE|DELETE/i);
    for (const reference of ["https://example.test/photo.jpg", "C:\\private.jpg", "..\\photo.jpg"]) {
      query.mockResolvedValueOnce([{ reference, trackingNumber: tracking }]);
      await request(app).get("/api/operations/media/proofs/7").expect(409);
    }
    query.mockResolvedValueOnce([{ reference: null, trackingNumber: tracking }]);
    await request(app).get("/api/operations/media/proofs/7").expect(404);
    query.mockResolvedValueOnce([]);
    await request(app).get("/api/operations/media/proofs/7").expect(404);
  });

  it("propagates SQL, filesystem and malformed relation integrity failures as sanitized 503", async () => {
    const { app, query } = await fixture({ ...principal, roles: ["Operations", "ProofReader"] });
    query.mockRejectedValueOnce(new Error("secret-sql-host"));
    const unavailable = await request(app).get("/api/operations/media/proofs/7").expect(503);
    expect(JSON.stringify(unavailable.body)).not.toContain("secret-sql-host");
    query.mockResolvedValueOnce([{ reference: `private-media:v1:${randomUUID()}`, trackingNumber: tracking }]);
    const missing = await request(app).get("/api/operations/media/proofs/7").expect(503);
    expect(JSON.stringify(missing.body)).not.toContain(".private");
    query.mockResolvedValueOnce([{ reference: 123, trackingNumber: tracking }]);
    await request(app).get("/api/operations/media/proofs/7").expect(503);
  });

  it("denies linked photo access before SQL without the additional verified proof role", async () => {
    const { app, query } = await fixture();
    const result = await request(app).get("/api/operations/media/proofs/7").expect(403);
    expect(result.body.error).toMatchObject({ code: "PROOF_ACCESS_REQUIRED", requestId });
    expect(query).not.toHaveBeenCalled();
  });
});
