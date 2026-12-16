import { describe, expect, it, vi } from "vitest";
import { FabricDatabase } from "./database.js";
import { verifyPlanning } from "./verify-planning.js";

vi.mock("./database.js", () => ({ FabricDatabase: vi.fn() }));

describe("planning verification opt-in", () => {
  it("plans without configuration or constructing a SQL client", async () => {
    expect(await verifyPlanning([], {})).toMatchObject({ status: "planned", mode: "no-connection" });
    expect(await verifyPlanning(["--help", "--apply"], {})).toMatchObject({ status: "planned" });
    expect(FabricDatabase).not.toHaveBeenCalled();
  });

  it("rejects a mismatched write target before any SQL connection", async () => {
    await expect(verifyPlanning(["--apply", "--server", "other.invalid", "--database", "demo"],
      { SQL_SERVER: "expected.invalid", SQL_DATABASE: "demo" })).rejects.toMatchObject({ stage: "target" });
    expect(FabricDatabase).not.toHaveBeenCalled();
  });

  it("rejects missing targets, default credentials and unknown flags without SQL", async () => {
    const environment = { SQL_SERVER: "expected.invalid", SQL_DATABASE: "demo" };
    await expect(verifyPlanning(["--apply"], environment)).rejects.toMatchObject({ stage: "target" });
    await expect(verifyPlanning(["--apply", "--server", "expected.invalid", "--database", "demo"],
      { ...environment, SQL_AUTH_MODE: "default" })).rejects.toMatchObject({ stage: "target" });
    await expect(verifyPlanning(["--apply", "--dry-run"], environment))
      .rejects.toMatchObject({ stage: "arguments" });
    expect(FabricDatabase).not.toHaveBeenCalled();
  });
});
