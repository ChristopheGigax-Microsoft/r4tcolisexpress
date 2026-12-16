import { describe, expect, it, vi } from "vitest";
import { SqlParcelCommands } from "./parcel-commands.js";

const uuid = "00000000-0000-4000-8000-000000000001";
const parcel = { id: 8, trackingNumber: uuid, state: "EnTransit", senderId: 7,
  warehouseId: 3, truckId: null, version: "A".repeat(64) };
const command = { trackingNumber: uuid, expectedVersion: parcel.version,
  reason: "Pris en charge", actor: { tenantId: uuid, objectId: uuid, requestId: uuid } };

describe("conditional existing-model commands", () => {
  it("uses a single locked transaction and the existing procedure with both explicit location parameters", async () => {
    const query = vi.fn().mockResolvedValue([{ outcome: "updated", ...parcel }]);
    expect(await new SqlParcelCommands({ query }).moveToTransit(command))
      .toEqual({ outcome: "updated", parcel });
    const [sql, parameters] = query.mock.calls[0]!;
    expect(query).toHaveBeenCalledTimes(1);
    expect(sql).toContain("WITH (UPDLOCK, HOLDLOCK)");
    expect(sql).toContain("@actualVersion <> @expectedVersion");
    expect(sql).toContain("EXEC dbo.MettreAJourSuiviColis");
    expect(sql).toContain("@EntrepotId = @warehouseId, @CamionId = @truckId");
    expect(sql).toContain("IF XACT_STATE() <> 0 ROLLBACK TRANSACTION");
    expect(sql).not.toMatch(/INSERT\s+INTO|CREATE\s+TABLE|cockpit\./i);
    expect(sql).not.toContain(command.reason);
    expect(parameters).toContainEqual({ name: "expectedVersion", kind: "text", value: parcel.version });
    expect(parameters).toContainEqual(expect.objectContaining({
      name: "comment", value: expect.stringContaining(command.reason),
    }));
  });

  it("maps no-effect, stale-version and refused results without hiding a SQL failure", async () => {
    const query = vi.fn().mockResolvedValueOnce([{ outcome: "unchanged", ...parcel }])
      .mockResolvedValueOnce([{ outcome: "conflict" }])
      .mockResolvedValueOnce([{ outcome: "transition_refused" }])
      .mockRejectedValueOnce(new Error("transaction rolled back"));
    const commands = new SqlParcelCommands({ query });
    expect((await commands.moveToTransit(command)).outcome).toBe("unchanged");
    expect(await commands.moveToTransit(command)).toEqual({ outcome: "conflict" });
    expect(await commands.moveToTransit(command)).toEqual({ outcome: "transition_refused" });
    await expect(commands.moveToTransit(command)).rejects.toThrow("transaction rolled back");
  });

  it("reads a version without coercing the history BIGINT through JavaScript", async () => {
    const query = vi.fn().mockResolvedValueOnce([parcel]).mockResolvedValueOnce([]);
    const commands = new SqlParcelCommands({ query });
    expect(await commands.current(uuid)).toEqual(parcel);
    expect(query.mock.calls[0]?.[0]).toContain("CONVERT(varchar(20), MAX(h.Id))");
    expect(await commands.current(uuid)).toBeNull();
  });
});
