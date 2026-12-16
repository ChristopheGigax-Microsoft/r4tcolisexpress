import { beforeEach, describe, expect, it, vi } from "vitest";
import { AzureCliCredential } from "@azure/identity";
import { FabricDatabase } from "./database.js";
import { verifyTransit } from "./verify-transit.js";

vi.mock("@azure/identity", () => ({ AzureCliCredential: vi.fn() }));
vi.mock("./database.js", () => ({ FabricDatabase: vi.fn() }));

const environment = {
  SQL_SERVER: "example.invalid", SQL_DATABASE: "demo",
  ENTRA_TENANT_ID: "00000000-0000-4000-8000-000000000001",
  ENTRA_API_AUDIENCE: "00000000-0000-4000-8000-000000000002",
  ENTRA_SPA_CLIENT_ID: "00000000-0000-4000-8000-000000000003",
};

beforeEach(() => vi.clearAllMocks());

describe("dedicated SQL verification write guard", () => {
  it.each([[], ["--help", "--apply"]])("plans without SQL settings or credentials: %j", async (...args) => {
    expect(await verifyTransit(args, {})).toMatchObject({ status: "planned", mode: "no-connection" });
    expect(FabricDatabase).not.toHaveBeenCalled();
    expect(AzureCliCredential).not.toHaveBeenCalled();
  });

  it.each([
    ["--apply"],
    ["--apply", "--server", "other.invalid", "--database", "demo"],
    ["--apply", "--server", "example.invalid", "--database", "other"],
  ])("rejects an absent or different confirmed target: %j", async (...args) => {
    await expect(verifyTransit(args, environment)).rejects.toMatchObject({ stage: "target" });
    expect(FabricDatabase).not.toHaveBeenCalled();
    expect(AzureCliCredential).not.toHaveBeenCalled();
  });

  it("refuses default credentials before constructing a database or operator credential", async () => {
    await expect(verifyTransit(["--apply", "--server", "example.invalid", "--database", "demo"],
      { ...environment, SQL_AUTH_MODE: "default" })).rejects.toMatchObject({ stage: "target" });
    expect(FabricDatabase).not.toHaveBeenCalled();
    expect(AzureCliCredential).not.toHaveBeenCalled();
  });

  it("rejects unknown arguments instead of interpreting them as write approval", async () => {
    await expect(verifyTransit(["--unexpected-flag"], environment))
      .rejects.toMatchObject({ stage: "arguments" });
    expect(FabricDatabase).not.toHaveBeenCalled();
    expect(AzureCliCredential).not.toHaveBeenCalled();
  });
});
