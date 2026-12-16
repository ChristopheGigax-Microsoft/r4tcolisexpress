import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createParcelAttentionRouter, readParcelAttention } from "./parcel-attention.js";

const instant = new Date("2026-12-15T12:00:00Z");
const search = { hours: 24, page: 1, pageSize: 25 };

describe("parcel attention read model", () => {
  it("preserves missing history and does not infer a lost status", async () => {
    const query = vi.fn().mockResolvedValue([{ checkedAt: instant, total: 1, id: 8,
      trackingNumber: "2a747a07-3aaa-4b5b-8d9a-a5bbd3408632", state: "EnTransit",
      senderId: 7, warehouseId: null, truckId: null, lastEventAt: null }]);
    const result = await readParcelAttention({ query }, search);
    expect(result.items[0]).toMatchObject({ state: "EnTransit", lastEventAt: null });
    expect(result.checkedAt).toBe("2026-12-15T12:00:00.000Z");
    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toContain("OUTER APPLY");
    expect(sql).toContain("c.C19 = N'Perdu'");
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|INSERT)\b/i);
    expect(values).toContainEqual({ name: "hours", kind: "int", value: 24 });
  });

  it("keeps a total even for an empty page and validates the requested threshold", async () => {
    const query = vi.fn().mockResolvedValue([{ checkedAt: instant, total: 9, id: null }]);
    expect(await readParcelAttention({ query }, { ...search, page: 3 })).toMatchObject({ total: 9, items: [] });
    await expect(readParcelAttention({ query }, { ...search, hours: 0 })).rejects.toThrow();
    await expect(readParcelAttention({ query }, { ...search, hours: 8761 })).rejects.toThrow();
  });

  it("keeps declared losses and old events as distinct persisted facts", async () => {
    const query = vi.fn().mockResolvedValue([{ checkedAt: instant, total: 2, id: 8,
      trackingNumber: "2a747a07-3aaa-4b5b-8d9a-a5bbd3408632", state: "Perdu",
      senderId: 7, warehouseId: null, truckId: null, lastEventAt: instant },
    { checkedAt: instant, total: 2, id: 9,
      trackingNumber: "00000000-0000-4000-8000-000000000001", state: "EnLivraison",
      senderId: 7, warehouseId: null, truckId: 1, lastEventAt: new Date("2026-12-13T12:00:00Z") }]);
    const result = await readParcelAttention({ query }, search);
    expect(result.items.map((item) => [item.state, item.lastEventAt])).toEqual([
      ["Perdu", "2026-12-15T12:00:00.000Z"], ["EnLivraison", "2026-12-13T12:00:00.000Z"],
    ]);
  });

  it("rejects missing and invalid thresholds before querying", async () => {
    const query = vi.fn();
    const app = express();
    app.use(createParcelAttentionRouter({ query }));
    app.use((_error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.sendStatus(400));
    await request(app).get("/attention/parcels").expect(400);
    await request(app).get("/attention/parcels?hours=0").expect(400);
    expect(query).not.toHaveBeenCalled();
  });
});
