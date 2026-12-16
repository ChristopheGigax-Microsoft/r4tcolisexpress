import { describe, expect, it, vi } from "vitest";
import { readDeliveryEvidence } from "./delivery-evidence.js";

const trackingNumber = "2a747a07-3aaa-4b5b-8d9a-a5bbd3408632";
const row = { state: "Livre", checkedAt: new Date("2026-12-15T12:00:00Z"),
  attemptId: null, tourId: null, attemptedAt: null, result: null,
  proofId: null, proofAt: null, recipientName: null, hasPhotoReference: false };

describe("existing delivery evidence", () => {
  it("finds a delivered parcel without assignments and warns rather than fabricating proof", async () => {
    const query = vi.fn().mockResolvedValue([row]);
    const result = await readDeliveryEvidence({ query }, trackingNumber);
    expect(result?.attempts).toEqual([]);
    expect(result?.warnings.join(" ")).toContain("sans tentative");
    expect(query).toHaveBeenCalledWith(expect.stringContaining("LEFT JOIN dbo.ColisTournees"),
      [{ name: "trackingNumber", kind: "uuid", value: trackingNumber }]);
  });

  it("keeps failed attempts distinct and treats a later return as compatible with historical delivery", async () => {
    const delivered = { ...row, state: "Retourne", attemptId: 2, tourId: 1,
      attemptedAt: new Date("2026-12-15T11:00:00Z"), result: "Livre",
      proofId: 8, proofAt: new Date("2026-12-15T11:00:00Z"), recipientName: "Personne fictive",
      hasPhotoReference: true };
    const result = await readDeliveryEvidence({ query: vi.fn().mockResolvedValue([
      delivered, { ...row, state: "Retourne", attemptId: 1, tourId: 1,
        attemptedAt: new Date("2026-12-14T11:00:00Z"), result: "Absent" },
    ]) }, trackingNumber);
    expect(result?.attempts.map((attempt) => attempt.result)).toEqual(["Livre", "Absent"]);
    expect(result?.warnings).toEqual([]);
    expect(result?.attempts[0]?.proof).toEqual({ id: 8, recordedAt: "2026-12-15T11:00:00.000Z",
      recipientName: "Personne fictive", hasPhotoReference: true });
    expect(await readDeliveryEvidence({ query: vi.fn().mockResolvedValue([]) }, trackingNumber)).toBeNull();
  });
});
