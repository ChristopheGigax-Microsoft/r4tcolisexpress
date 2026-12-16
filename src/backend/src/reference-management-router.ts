import express, { type Response } from "express";
import { z } from "zod";
import { parseReferenceInput, referenceKindSchema, type ReferenceManagementService } from "./reference-management.js";

const idSchema = z.string().regex(/^[1-9]\d*$/).transform(Number)
  .pipe(z.number().int().positive().max(2_147_483_647));

function reject(response: Response, status: number, code: string, message: string): void {
  response.status(status).json({ error: { code, message, requestId: String(response.locals.requestId) } });
}

/** Mount under /api/operations AFTER the parent's verified Operations middleware.
 * Never accepts identity from request headers/body; a verified principal in response.locals
 * is mandatory. SQL failures deliberately reach the parent's generic 503 handler.
 */
export function createReferenceManagementRouter(service: ReferenceManagementService): express.Router {
  const router = express.Router();
  router.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    const principal = z.object({ tenantId: z.uuid(), objectId: z.uuid(), roles: z.array(z.string()) })
      .safeParse(response.locals.principal);
    if (!principal.success || !principal.data.roles.includes("Operations")) {
      reject(response, 403, "FORBIDDEN", "Accès exploitation requis.");
      return;
    }
    next();
  });
  router.get("/management/:kind/:id", async (request, response) => {
    const kind = referenceKindSchema.safeParse(request.params.kind);
    const id = idSchema.safeParse(request.params.id);
    if (!kind.success || !id.success) {
      reject(response, 400, "INVALID_REFERENCE", "Référence invalide.");
      return;
    }
    const resource = await service.current(kind.data, id.data);
    if (!resource) {
      reject(response, 404, "NOT_FOUND", "Fiche introuvable.");
      return;
    }
    response.set("ETag", `"${resource.version}"`).json(resource);
  });
  router.put("/management/:kind/:id", express.json({ limit: "4kb" }), async (request, response) => {
    const kind = referenceKindSchema.safeParse(request.params.kind);
    const id = idSchema.safeParse(request.params.id);
    if (!kind.success || !id.success) {
      reject(response, 400, "INVALID_REFERENCE", "Référence invalide.");
      return;
    }
    let input;
    try { input = parseReferenceInput(kind.data, request.body); }
    catch {
      reject(response, 400, "INVALID_BODY", "Champs invalides.");
      return;
    }
    const match = request.header("If-Match");
    if (!match) {
      reject(response, 428, "PRECONDITION_REQUIRED", "Relisez la fiche.");
      return;
    }
    if (!/^"[A-F0-9]{64}"$/.test(match)) {
      reject(response, 400, "INVALID_VERSION", "Version invalide.");
      return;
    }
    const result = await service.update(id.data, match.slice(1, -1), input);
    if (result.outcome === "updated" || result.outcome === "unchanged") {
      response.set("ETag", `"${result.resource.version}"`).json(result.resource);
      return;
    }
    const status = result.outcome === "not_found" ? 404 : result.outcome === "conflict" ? 412 : 409;
    const message = {
      not_found: "Fiche introuvable. Vérifiez son identifiant.",
      conflict: "La fiche a changé. Relisez la fiche avant de réessayer.",
      resource_busy: "Ressource engagée dans une tournée. Vérifiez son planning avant de réessayer.",
      warehouse_missing: "Entrepôt de rattachement introuvable. Vérifiez son identifiant.",
    }[result.outcome];
    reject(response, status, result.outcome.toUpperCase(), message);
  });
  return router;
}
