import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import { loadConfiguration } from "./config.js";
import { FabricDatabase } from "./database.js";

const expectedDatabase = "R4TColisExpress-1f8aa410-6b3e-420d-9a95-f603c263e029";
const { values } = parseArgs({ options: {
  apply: { type: "boolean" }, server: { type: "string" }, database: { type: "string" },
} });

if (!values.apply) {
  console.info("Dry run: no database connection or writes. Confirm the dedicated Hackathon Fabric target before applying.");
} else {
  const { sql, auth } = loadConfiguration(process.env);
  if (!auth || sql.authMode !== "azure-cli" || values.server?.toLowerCase() !== sql.server.toLowerCase() ||
      values.database !== sql.database || sql.database !== expectedDatabase ||
      !sql.server.toLowerCase().endsWith(".database.fabric.microsoft.com")) {
    throw new Error("Explicit, authorized Hackathon Fabric target is required.");
  }

  const database = new FabricDatabase(sql);
  try {
    const script = await readFile(new URL("../../../sql/cockpit-auto-planning-demo.sql", import.meta.url), "utf8");
    const rows = z.array(z.object({
      warehouseId: z.number().int().positive(), senderId: z.number().int().positive(),
      driverId: z.number().int().positive(), truckId: z.number().int().positive(),
      parcelCount: z.number().int().nonnegative(),
    })).length(1).parse(await database.query(script));
    console.info(JSON.stringify(rows[0]));
  } finally {
    await database.close();
  }
}
