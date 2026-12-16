import express, { type ErrorRequestHandler } from "express";
import { z } from "zod";
import type { Principal } from "./authentication.js";
import type { SqlReader } from "./database.js";
import { MAX_MEDIA_BYTES, PrivateMediaProblem, type PrivateMediaVault } from "./private-media.js";

const principalSchema = z.object({ tenantId: z.uuid(), objectId: z.uuid(), roles: z.array(z.string()) });
const parcelSchema = z.object({ trackingNumber: z.uuid() });
const proofSchema = z.object({ reference: z.string().nullable(), trackingNumber: z.uuid() });

/** Mount after trusted Operations authentication, never on a public or static-files route. */
export function createPrivateMediaRouter(vault: PrivateMediaVault, database: SqlReader): express.Router {
  const router = express.Router();
  router.use((_request, response, next) => {
    response.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "no-referrer" });
    const actor = principalSchema.safeParse(response.locals.principal);
    if (!actor.success) return next(new PrivateMediaProblem(401, "UNAUTHENTICATED", "Connexion employé requise."));
    if (!actor.data.roles.includes("Operations")) {
      return next(new PrivateMediaProblem(403, "FORBIDDEN", "Le rôle exploitation est requis."));
    }
    next();
  });

  async function requireParcel(trackingNumber: string) {
    const rows = await database.query(
      "SELECT CONVERT(varchar(36), C01) AS trackingNumber FROM dbo.Colis WHERE C01 = @trackingNumber;",
      [{ name: "trackingNumber", kind: "uuid", value: trackingNumber }],
    );
    if (!rows.length) throw new PrivateMediaProblem(404, "PARCEL_NOT_FOUND", "Colis introuvable.");
    if (rows.length !== 1) throw new Error("Nonunique parcel");
    const parsed = parcelSchema.safeParse(rows[0]);
    if (!parsed.success) throw new Error("Invalid parcel media relation");
    const parcel = parsed.data;
    if (parcel.trackingNumber.toLowerCase() !== trackingNumber.toLowerCase()) throw new Error("Parcel relation mismatch");
  }

  router.post("/media/parcels/:trackingNumber", async (request, _response, next) => {
    const tracking = z.uuid().safeParse(request.params.trackingNumber);
    if (!tracking.success) throw new PrivateMediaProblem(400, "INVALID_PARCEL", "Numéro de suivi UUID requis.");
    await requireParcel(tracking.data);
    const length = request.header("content-length");
    if (length && !/^\d+$/.test(length)) {
      throw new PrivateMediaProblem(400, "MEDIA_REQUEST_INVALID", "Taille de la requête invalide.");
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(request.header("content-type") ?? "")) {
      throw new PrivateMediaProblem(415, "MEDIA_FORMAT_INVALID", "Photo JPEG, PNG ou WebP requise.");
    }
    next();
  // The bounded parser checks both Content-Length and streamed bytes, draining failed uploads before replying.
  }, express.raw({ type: () => true, limit: MAX_MEDIA_BYTES, inflate: false }),
  async (request, response) => {
    if (!Buffer.isBuffer(request.body)) {
      throw new PrivateMediaProblem(400, "MEDIA_BODY_REQUIRED", "Une photo binaire est requise.");
    }
    const result = await vault.stage(request.body, request.header("content-type")!,
      response.locals.principal as Principal, String(request.params.trackingNumber).toLowerCase());
    response.status(201).json(result);
  });

  router.get("/media/drafts/:id", async (request, response) => {
    const id = String(request.params.id);
    const trackingNumber = vault.authorizeDraft(id, request.header("x-media-ticket") ?? "",
      response.locals.principal as Principal);
    await requireParcel(trackingNumber);
    const bytes = await vault.readReference(`private-media:v1:${id}`);
    response.type("image/jpeg").set("Content-Disposition", "inline").send(bytes);
  });

  router.get("/media/proofs/:id", async (request, response) => {
    const actor = principalSchema.parse(response.locals.principal);
    if (!actor.roles.includes("ProofReader")) {
      throw new PrivateMediaProblem(403, "PROOF_ACCESS_REQUIRED", "Habilitation de lecture des photos requise.");
    }
    const id = z.coerce.number().int().positive().max(2_147_483_647).safeParse(request.params.id);
    if (!id.success) throw new PrivateMediaProblem(400, "INVALID_PROOF", "Identifiant de preuve invalide.");
    const rows = await database.query(`SELECT p.C33 AS reference, CONVERT(varchar(36), c.C01) AS trackingNumber
      FROM dbo.PreuvesLivraison p
      JOIN dbo.TentativesLivraison tl ON tl.Id = p.TentativeLivraisonId
      JOIN dbo.ColisTournees ct ON ct.Id = tl.ColisTourneeId
      JOIN dbo.Colis c ON c.Id = ct.ColisId
      WHERE p.Id = @proofId;`, [{ name: "proofId", kind: "int", value: id.data }]);
    if (!rows.length) throw new PrivateMediaProblem(404, "PROOF_NOT_FOUND", "Preuve introuvable.");
    if (rows.length !== 1) throw new Error("Nonunique proof relation");
    const parsed = proofSchema.safeParse(rows[0]);
    if (!parsed.success) throw new Error("Invalid proof media relation");
    const proof = parsed.data;
    if (!proof.reference) throw new PrivateMediaProblem(404, "PHOTO_NOT_FOUND", "Aucune photo pour cette preuve.");
    const bytes = await vault.readReference(proof.reference);
    response.type("image/jpeg").set("Content-Disposition", "inline").send(bytes);
  });

  const errors: ErrorRequestHandler = (error: unknown, request, response, next) => {
    if (error instanceof PrivateMediaProblem) {
      request.resume();
      response.status(error.status).json({ error: {
        code: error.code, message: error.message, requestId: String(response.locals.requestId),
      } });
      return;
    }
    const parser = error as { type?: string };
    if (parser?.type === "entity.too.large" || parser?.type === "encoding.unsupported" ||
        parser?.type === "request.size.invalid" || parser?.type === "request.aborted") {
      const status = parser.type === "entity.too.large" ? 413 : parser.type === "encoding.unsupported" ? 415 : 400;
      response.status(status).json({ error: {
        code: "MEDIA_REQUEST_INVALID", message: "Envoi de photo invalide ou trop volumineux.",
        requestId: String(response.locals.requestId),
      } });
      return;
    }
    next(error);
  };
  router.use(errors);
  return router;
}
