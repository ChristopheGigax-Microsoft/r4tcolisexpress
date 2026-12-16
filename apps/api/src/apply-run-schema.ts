import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import { loadConfiguration } from "./config.js";
import { FabricDatabase } from "./database.js";

const { values } = parseArgs({ options: {
  apply: { type: "boolean" }, server: { type: "string" }, database: { type: "string" },
} });

if (!values.apply) {
  console.info("Dry run: --apply --server and --database must confirm the configured Fabric Hackathon target.");
} else {
  const { sql } = loadConfiguration(process.env);
  if (sql.authMode !== "azure-cli" || values.server?.toLowerCase() !== sql.server.toLowerCase() ||
      values.database !== sql.database || !sql.server.toLowerCase().endsWith(".database.fabric.microsoft.com")) {
    throw new Error("Explicit Fabric Hackathon target and Azure CLI configuration required.");
  }
  const database = new FabricDatabase(sql);
  try {
    const inventory = async () => z.object({
      parcels: z.number(), history: z.number(), trucks: z.number(), warehouses: z.number(),
    }).parse((await database.query(`SELECT (SELECT COUNT(*) FROM dbo.Colis) AS parcels,
      (SELECT COUNT(*) FROM dbo.HistoriqueColis) AS history, (SELECT COUNT(*) FROM dbo.Camions) AS trucks,
      (SELECT COUNT(*) FROM dbo.Entrepots) AS warehouses`))[0]);
    const before = await inventory();
    if (before.parcels < 4302 || before.history < 14776 || before.trucks < 22 || before.warehouses !== 6) {
      throw new Error("Fabric inventory does not match the Hackathon data baseline.");
    }
    const script = await readFile(new URL("../../../sql/cockpit-parcours.sql", import.meta.url), "utf8");
    const result = z.object({ outcome: z.enum(["created", "existing"]) }).parse((await database.query(script))[0]);
    const after = await inventory();
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Business inventory changed during migration.");
    console.info(JSON.stringify({ ...result, businessCountsUnchanged: true, ...after }));
  } finally { await database.close(); }
}
