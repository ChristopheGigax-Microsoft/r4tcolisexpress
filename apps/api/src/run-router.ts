import express, { type ErrorRequestHandler } from "express";
import { z } from "zod";
import { HttpProblem } from "./app.js";
import { MAX_MEDIA_BYTES, PrivateMediaProblem, type PrivateMediaVault } from "./private-media.js";
import { commandSchema, runCommand, RunCommandProblem } from "./run-commands.js";
import type { SqlReader } from "./database.js";
import type { SqlRunReader } from "./run-reader.js";

const principal = z.object({ tenantId: z.uuid(), objectId: z.uuid(), roles: z.array(z.string()) });
const tourId = z.coerce.number().int().positive().max(2_147_483_647);
const mediaType = z.enum(["image/jpeg", "image/png", "image/webp"]);

/** Mounts only beneath authenticated scope; the driver must also be mapped in SQL. */
export function createRunRouter(scope: "operations" | "driver", database: SqlReader,
  reader: SqlRunReader, vault: PrivateMediaVault) {
  const router = express.Router();
  router.get("/run/tours", async (_request, response) => {
    response.json({ items: await reader.list(scope, principal.parse(response.locals.principal)) });
  });
  router.get("/run/tours/:id", async (request, response) => {
    const result = await reader.detail(scope, principal.parse(response.locals.principal),
      tourId.parse(request.params.id));
    if (!result) throw new HttpProblem(404, "TOUR_NOT_FOUND", "Tournée introuvable.");
    response.json(result);
  });
  router.post("/run/tours/:id/commands", express.json({ limit: "8kb" }), async (request, response) => {
    const parsed = commandSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpProblem(400, "INVALID_COMMAND", "La commande de tournée est invalide.");
    const result = await runCommand(database, principal.parse(response.locals.principal), scope,
      tourId.parse(request.params.id), parsed.data, (depositId) => vault.hasPhoto(depositId));
    response.json(result);
  });
  if (scope === "driver") {
    router.post("/run/tours/:id/parcels/:trackingNumber/photo", async (request, response, next) => {
      const actor = principal.parse(response.locals.principal);
      const id = tourId.parse(request.params.id);
      const trackingNumber = z.uuid().parse(request.params.trackingNumber);
      if (!await reader.canStagePhoto(actor, id, trackingNumber)) {
        request.resume();
        throw new HttpProblem(404, "PHOTO_NOT_AVAILABLE", "Aucun dépôt photo disponible pour ce colis et cette visite.");
      }
      if (!mediaType.safeParse(request.header("content-type")).success) {
        request.resume();
        throw new HttpProblem(415, "MEDIA_FORMAT_INVALID", "Photo JPEG, PNG ou WebP requise.");
      }
      next();
    }, express.raw({ type: () => true, limit: MAX_MEDIA_BYTES, inflate: false }), async (request, response) => {
      if (!Buffer.isBuffer(request.body)) {
        throw new HttpProblem(400, "MEDIA_BODY_REQUIRED", "Une photo binaire est requise.");
      }
      const actor = principal.parse(response.locals.principal);
      const id = tourId.parse(request.params.id);
      const trackingNumber = z.uuid().parse(request.params.trackingNumber).toLowerCase();
      const stored = await vault.stage(request.body, mediaType.parse(request.header("content-type")),
        actor, trackingNumber);
      // On an uncertain SQL result keep the private file: a post-commit disconnect is not a rollback.
      if (!await reader.registerPhoto(actor, id, trackingNumber, stored.id, stored.expiresAt)) {
        await vault.discardUnregistered(stored.id);
        throw new HttpProblem(409, "PHOTO_NOT_AVAILABLE", "La visite a changé ; aucune photo n’a été liée.");
      }
      response.status(201).json({ id: stored.id, expiresAt: stored.expiresAt });
    });
  }
  const errors: ErrorRequestHandler = (error: unknown, _request, _response, next) => {
    if (error instanceof RunCommandProblem || error instanceof PrivateMediaProblem) {
      next(new HttpProblem(error.status, error.code, error.message));
    } else if (typeof error === "object" && error !== null && "type" in error &&
        error.type === "encoding.unsupported") {
      next(new HttpProblem(415, "MEDIA_FORMAT_INVALID", "Encodage de la requête non pris en charge."));
    } else next(error);
  };
  router.use(errors);
  return router;
}
