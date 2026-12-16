import { Router } from "express";
import { z } from "zod";
import type { SqlReader } from "./database.js";

const parameters = z.object({
  hours: z.coerce.number().int().min(1).max(8760),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
}).strict();
const date = z.union([z.date(), z.iso.datetime()]).transform((value) =>
  value instanceof Date ? value.toISOString() : value);
const record = z.object({
  id: z.number().int().positive(), trackingNumber: z.uuid(),
  state: z.enum(["Enregistre", "EnTransit", "EnLivraison", "Perdu"]),
  senderId: z.number().int().positive(), warehouseId: z.number().int().positive().nullable(),
  truckId: z.number().int().positive().nullable(),
  lastEventAt: date.nullable(),
});

/** Reads possible investigation candidates only; an old or absent event does not declare a loss. */
export async function readParcelAttention(database: SqlReader, search: z.infer<typeof parameters>) {
  const { hours, page, pageSize } = parameters.parse(search);
  const rows = await database.query(`
    DECLARE @checkedAt datetime2(7) = SYSUTCDATETIME();
    WITH matching AS (
      SELECT c.Id AS id, CONVERT(varchar(36), c.C01) AS trackingNumber,
        c.C19 AS state, c.ExpediteurId AS senderId, c.EntrepotId AS warehouseId,
        c.CamionId AS truckId, h.C28 AS lastEventAt
      FROM dbo.Colis c
      OUTER APPLY (
        SELECT TOP (1) C28 FROM dbo.HistoriqueColis
        WHERE ColisId = c.Id ORDER BY C28 DESC, Id DESC
      ) h
      WHERE c.C19 = N'Perdu' OR (
        c.C19 IN (N'Enregistre', N'EnTransit', N'EnLivraison')
        AND (h.C28 IS NULL OR h.C28 < DATEADD(hour, -@hours, @checkedAt))
      )
    )
    SELECT @checkedAt AS checkedAt, totals.total, items.*
    FROM (SELECT COUNT(*) AS total FROM matching) totals
    OUTER APPLY (
      SELECT * FROM matching ORDER BY id OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    ) items`, [
    { name: "hours", kind: "int", value: hours },
    { name: "offset", kind: "int", value: (page - 1) * pageSize },
    { name: "limit", kind: "int", value: pageSize },
  ]);
  const first = z.object({ checkedAt: date, total: z.number().int().nonnegative() }).safeParse(rows[0]);
  if (!first.success) throw new Error("Invalid SQL attention summary", { cause: first.error });
  const items = z.array(record).safeParse(rows
    .filter((row) => !z.object({ id: z.null() }).safeParse(row).success));
  if (!items.success) throw new Error("Invalid SQL attention items", { cause: items.error });
  return { ...first.data, hours, page, pageSize, items: items.data };
}

/** Mount only behind verified Operations authorization. */
export function createParcelAttentionRouter(database: SqlReader) {
  const router = Router();
  router.get("/attention/parcels", async (request, response) => {
    response.json(await readParcelAttention(database, parameters.parse(request.query)));
  });
  return router;
}
