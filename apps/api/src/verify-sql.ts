import { loadConfiguration } from "./config.js";
import { FabricDatabase } from "./database.js";
import { SqlCockpitReader } from "./repository.js";
import { z } from "zod";
import { SqlParcelCommands } from "./parcel-commands.js";
import { catalogKinds } from "@r4t/contracts";
import { SqlReferenceManagement } from "./reference-management.js";
import { readDeliveryEvidence } from "./delivery-evidence.js";
import { readParcelAttention } from "./parcel-attention.js";

const database = new FabricDatabase(loadConfiguration(process.env).sql);
try {
  const reader = new SqlCockpitReader(database);
  await reader.ping();
  const counts = await database.query(`
    SELECT (SELECT COUNT(*) FROM dbo.Colis) AS parcels,
      (SELECT COUNT(*) FROM dbo.HistoriqueColis) AS events,
      (SELECT COUNT(*) FROM dbo.Entrepots) AS warehouses,
      (SELECT COUNT(*) FROM dbo.Camions) AS trucks,
      (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0) AS tables,
      CAST(DATABASEPROPERTYEX(DB_NAME(), 'Collation') AS nvarchar(128)) AS collation`);
  const inventory = z.object({
    parcels: z.number(), events: z.number(), warehouses: z.number(),
    trucks: z.number(), tables: z.number(), collation: z.string(),
  }).parse(counts[0]);
  // Verify every persisted UUID, including terminal states and missing locations.
  let checked = 0;
  let missingLocation = 0;
  const states = new Set<string>();
  const firstPage = await reader.parcels({ page: 1, pageSize: 100 });
  const attention = await readParcelAttention(database, { hours: 24, page: 1, pageSize: 25 });
  if (attention.items.length > attention.total) throw new Error("Attention page count invalid");
  for (const item of attention.items) {
    if (item.state !== "Perdu" && item.lastEventAt !== null &&
        Date.parse(item.lastEventAt) >= Date.parse(attention.checkedAt) - 24 * 60 * 60 * 1000) {
      throw new Error("Attention threshold invalid");
    }
  }
  for (let page = 1; page <= Math.ceil(firstPage.total / 100); page++) {
    const result = page === 1 ? firstPage : await reader.parcels({ page, pageSize: 100 });
    for (const parcel of result.items) {
      checked++;
      states.add(parcel.state);
      if (parcel.warehouseId === null && parcel.truckId === null) missingLocation++;
    }
  }
  if (checked !== inventory.parcels) throw new Error("Inventory changed during verification");
  const sample = firstPage.items[0];
  if (sample) {
    const exact = await reader.parcels({
      trackingNumber: sample.trackingNumber, state: "Annule", page: 1, pageSize: 25,
    });
    if (exact.items[0]?.trackingNumber !== sample.trackingNumber) throw new Error("Exact lookup failed");
    if (!(await reader.publicTracking(sample.trackingNumber))) throw new Error("Public lookup failed");
    await reader.history(sample.trackingNumber);
    const current = await new SqlParcelCommands(database).current(sample.trackingNumber);
    if (current?.trackingNumber !== sample.trackingNumber) throw new Error("Versioned read failed");
    const evidence = await readDeliveryEvidence(database, sample.trackingNumber);
    if (evidence?.trackingNumber !== sample.trackingNumber) throw new Error("Delivery evidence lookup failed");
  }
  await reader.senders({ name: "%_['é", page: 1, pageSize: 25 });
  const senderPage = await reader.senders({ page: 1, pageSize: 25 });
  const sender = senderPage.items[0];
  const management = new SqlReferenceManagement(database);
  if (sender) {
    if (!(await reader.sender(sender.id))) throw new Error("Sender detail lookup failed");
    const associated = await reader.parcels({ senderId: sender.id, page: 1, pageSize: 25 });
    if (associated.items.some((parcel) => parcel.senderId !== sender.id)) {
      throw new Error("Sender parcel scope failed");
    }
    if (!(await management.current("senders", sender.id))) throw new Error("Versioned sender lookup failed");
  }
  const catalogs: Record<string, number> = {};
  for (const kind of catalogKinds) {
    const catalog = await reader.catalog(kind, { page: 1, pageSize: 25 });
    catalogs[kind] = catalog.total;
    if (kind !== "tours" && catalog.items[0] &&
        !(await management.current(kind, catalog.items[0].id))) {
      throw new Error("Versioned catalog lookup failed");
    }
    if (kind === "tours") {
      if (catalog.items.length === 0) await reader.tourStops(2_147_483_647);
      for (const tour of catalog.items) {
        if (!(await reader.tourStops(tour.id))) throw new Error("Tour stop lookup failed");
      }
    }
  }
  if (catalogs.warehouses !== inventory.warehouses || catalogs.trucks !== inventory.trucks) {
    throw new Error("Catalog inventory changed during verification");
  }
  console.info(JSON.stringify({
    status: "passed", mode: "read-only", ...inventory, checked, states: [...states], missingLocation, catalogs,
  }));
} finally {
  await database.close();
}
