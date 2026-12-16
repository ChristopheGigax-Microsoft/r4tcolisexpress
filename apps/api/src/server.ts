import { createApp } from "./app.js";
import { createTokenVerifier } from "./authentication.js";
import { loadConfiguration } from "./config.js";
import { FabricDatabase } from "./database.js";
import { SqlCockpitReader } from "./repository.js";
import { SqlParcelCommands } from "./parcel-commands.js";
import { SqlTourPlanning } from "./tour-planning.js";
import { createDeliveryEvidenceRouter } from "./delivery-evidence.js";
import { SqlReferenceManagement } from "./reference-management.js";
import { createReferenceManagementRouter } from "./reference-management-router.js";
import { fileURLToPath } from "node:url";
import { PrivateMediaVault } from "./private-media.js";
import { createPrivateMediaRouter } from "./private-media-router.js";
import { createParcelAttentionRouter } from "./parcel-attention.js";
import { createRunRouter } from "./run-router.js";
import { SqlRunReader } from "./run-reader.js";
import { AutomaticPlanningService } from "./automatic-planning-service.js";
import { createAutomaticPlanningRouter } from "./automatic-planning-router.js";
import { createSystemEventsRouter } from "./system-events.js";

const configuration = loadConfiguration(process.env);
const shutdownController = new AbortController();
const database = new FabricDatabase(configuration.sql);
const vault = await PrivateMediaVault.open(fileURLToPath(new URL("../../../.private/media", import.meta.url)));
const run = new SqlRunReader(database);
const simulation = configuration.simulation;
const app = createApp({
  reader: new SqlCockpitReader(database, simulation ? (tracking) => run.publicTracking(tracking, simulation) : undefined),
  commands: new SqlParcelCommands(database, simulation !== null),
  planning: new SqlTourPlanning(database),
  operationsRouters: [createDeliveryEvidenceRouter(database),
    createReferenceManagementRouter(new SqlReferenceManagement(database)),
    createPrivateMediaRouter(vault, database), createParcelAttentionRouter(database),
    createSystemEventsRouter(process.env.R4T_EVENTS_API_KEY?.trim() || undefined, database),
    ...(simulation ? [createRunRouter("operations", database, run, vault),
      createAutomaticPlanningRouter(new AutomaticPlanningService(database))] : [])],
  ...(simulation ? { driverRouter: createRunRouter("driver", database, run, vault) } : {}),
  auth: configuration.auth,
  shutdownSignal: shutdownController.signal,
  verifyToken: configuration.auth ? createTokenVerifier(configuration.auth) : null,
});
const server = app.listen(configuration.port, configuration.host, () => {
  console.info(JSON.stringify({
    event: "api_started", port: configuration.port, authenticationConfigured: !!configuration.auth,
  }));
});
server.requestTimeout = 30_000;

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  shutdownController.abort();
  const deadline = setTimeout(() => {
    console.error(JSON.stringify({ event: "shutdown_timeout" }));
    process.exit(1);
  }, 20_000).unref();
  server.close(() => {
    void database.close().then(() => {
      clearTimeout(deadline);
    }).catch(() => {
      console.error(JSON.stringify({ event: "shutdown_database_failed" }));
      process.exitCode = 1;
    });
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
