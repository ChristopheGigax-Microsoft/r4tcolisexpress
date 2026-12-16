import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import { loadConfiguration } from "./config.js";
import { FabricDatabase } from "./database.js";

const { values } = parseArgs({ options: {
  apply: { type: "boolean" }, server: { type: "string" }, database: { type: "string" },
  "demo-object-id": { type: "string" },
} });

if (!values.apply) {
  console.info("Dry run: confirm the Fabric Hackathon target and the authorized demo account's object ID.");
} else {
  const { sql, auth } = loadConfiguration(process.env);
  if (!auth || sql.authMode !== "azure-cli" || values.server?.toLowerCase() !== sql.server.toLowerCase() ||
      values.database !== sql.database || !sql.server.toLowerCase().endsWith(".database.fabric.microsoft.com")) {
    throw new Error("Explicit Fabric Hackathon target and matching Entra configuration required.");
  }
  const objectId = z.uuid().parse(values["demo-object-id"]);
  const database = new FabricDatabase(sql);
  try {
    const script = await readFile(new URL("../../../sql/cockpit-demo.sql", import.meta.url), "utf8");
    const manifest = z.array(z.object({
      tourId: z.number(), stopId: z.number(), order: z.number(), trackingNumber: z.uuid(),
      expected: z.enum(["Livre", "Absent"]), state: z.string(),
    })).length(8).parse(await database.query(script, [
      { name: "tenantId", kind: "uuid", value: auth.tenantId },
      { name: "objectId", kind: "uuid", value: objectId },
    ]));
    console.info(JSON.stringify(manifest, null, 2));
  } finally { await database.close(); }
}
