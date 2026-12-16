import { Router } from "express";
import { z } from "zod";
import { parcelStates } from "@r4t/contracts";
import type { SqlReader } from "./database.js";

const date = z.union([z.date(), z.iso.datetime()]).transform((value) =>
  value instanceof Date ? value.toISOString() : value);
const rowSchema = z.object({
  state: z.enum(parcelStates), checkedAt: date,
  attemptId: z.number().int().positive().nullable(), tourId: z.number().int().positive().nullable(),
  attemptedAt: date.nullable(), result: z.string().nullable(),
  proofId: z.number().int().positive().nullable(), proofAt: date.nullable(),
  recipientName: z.string().nullable(), hasPhotoReference: z.boolean(),
});

/** Operations-only evidence, never returned as part of public tracking. No photo path is exposed. */
export async function readDeliveryEvidence(database: SqlReader, trackingNumber: string) {
  const rows = z.array(rowSchema).parse(await database.query(`
    SELECT c.C19 AS state, SYSUTCDATETIME() AS checkedAt,
      tl.Id AS attemptId, ct.TourneeId AS tourId, tl.C34 AS attemptedAt, tl.C35 AS result,
      p.Id AS proofId, p.C30 AS proofAt, p.C31 AS recipientName,
      CONVERT(bit, CASE WHEN p.C33 IS NULL THEN 0 ELSE 1 END) AS hasPhotoReference
    FROM dbo.Colis c
    LEFT JOIN dbo.ColisTournees ct ON ct.ColisId = c.Id
    LEFT JOIN dbo.TentativesLivraison tl ON tl.ColisTourneeId = ct.Id
    LEFT JOIN dbo.PreuvesLivraison p ON p.TentativeLivraisonId = tl.Id
    WHERE c.C01 = @trackingNumber
    ORDER BY tl.C34 DESC, tl.Id DESC`,
  [{ name: "trackingNumber", kind: "uuid", value: trackingNumber }]));
  const first = rows[0];
  if (!first) return null;
  const attempts = rows.flatMap((row) => row.attemptId === null ? [] : [{
    id: row.attemptId, tourId: row.tourId, recordedAt: row.attemptedAt, result: row.result,
    proof: row.proofId === null ? null : {
      id: row.proofId, recordedAt: row.proofAt, recipientName: row.recipientName,
      hasPhotoReference: row.hasPhotoReference,
    },
  }]);
  const warnings: string[] = [];
  if (first.state === "Livre" && !attempts.some((attempt) => attempt.result === "Livre" && attempt.proof)) {
    warnings.push("Livré déclaré sans tentative livrée et preuve liée vérifiables.");
  }
  if (attempts.some((attempt) => attempt.result === "Livre" && !attempt.proof)) {
    warnings.push("Une tentative déclarée livrée ne porte pas de preuve liée.");
  }
  if (attempts.some((attempt) => attempt.result !== "Livre" && attempt.proof)) {
    warnings.push("Une preuve est associée à une tentative non livrée : qualification nécessaire.");
  }
  if (first.state !== "Livre" && first.state !== "Retourne" &&
      attempts.some((attempt) => attempt.result === "Livre")) {
    warnings.push("L’état courant et une tentative livrée doivent être rapprochés, sans correction automatique.");
  }
  return { trackingNumber, state: first.state, checkedAt: first.checkedAt, attempts, warnings };
}

/** Must be mounted after verified Operations authorization. Reads existing relationships only. */
export function createDeliveryEvidenceRouter(database: SqlReader) {
  const router = Router();
  router.get("/parcels/:trackingNumber/delivery-evidence", async (request, response) => {
    const trackingNumber = z.uuid().parse(request.params.trackingNumber);
    const evidence = await readDeliveryEvidence(database, trackingNumber);
    if (!evidence) {
      response.status(404).json({ error: { code: "NOT_FOUND", message: "Colis introuvable.",
        requestId: String(response.locals.requestId) } });
      return;
    }
    response.json(evidence);
  });
  return router;
}
