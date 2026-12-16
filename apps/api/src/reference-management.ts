import { z } from "zod";
import type { SqlParameter, SqlReader } from "./database.js";

const text = (length: number) => z.string().min(1).max(length).refine((value) => value.trim().length > 0);
const sqlId = z.number().int().positive().max(2_147_483_647);
const version = z.string().regex(/^[A-F0-9]{64}$/);
const address = { name: text(200), address: text(255), postalCode: text(20),
  city: text(100), country: text(100) };
const inputs = {
  senders: z.object({ ...address, phone: text(30).nullable(), email: text(254).nullable() }).strict(),
  warehouses: z.object(address).strict(),
  trucks: z.object({ registration: text(30), name: text(100).nullable(), warehouseId: sqlId.nullable() }).strict(),
  drivers: z.object({ lastName: text(100), firstName: text(100), phone: text(30),
    email: text(254).nullable(), active: z.boolean() }).strict(),
};

export const referenceKindSchema = z.enum(["senders", "warehouses", "trucks", "drivers"]);
export type ReferenceKind = z.infer<typeof referenceKindSchema>;
export type ReferenceInput = {
  [K in ReferenceKind]: { kind: K } & z.infer<(typeof inputs)[K]>
}[ReferenceKind];
export type VersionedReference = ReferenceInput & { id: number; version: string };
export type ReferenceUpdateResult =
  | { outcome: "updated" | "unchanged"; resource: VersionedReference }
  | { outcome: "not_found" | "conflict" | "warehouse_missing" | "resource_busy" };

/** Existing rows only; stale versions conflict even when the submitted content matches. */
export interface ReferenceManagementService {
  current(kind: ReferenceKind, id: number): Promise<VersionedReference | null>;
  update(id: number, expectedVersion: string, input: ReferenceInput): Promise<ReferenceUpdateResult>;
}

/** Rejects unknown properties and applies the selected table's full-replacement contract. */
export function parseReferenceInput(kind: ReferenceKind, body: unknown): ReferenceInput {
  switch (kind) {
    case "senders": return { kind, ...inputs.senders.parse(body) };
    case "warehouses": return { kind, ...inputs.warehouses.parse(body) };
    case "trucks": return { kind, ...inputs.trucks.parse(body) };
    case "drivers": return { kind, ...inputs.drivers.parse(body) };
  }
}

function parseResource(kind: ReferenceKind, value: unknown): VersionedReference {
  switch (kind) {
    case "senders": return { kind, ...inputs.senders.extend({ id: sqlId, version }).strict().parse(value) };
    case "warehouses": return { kind, ...inputs.warehouses.extend({ id: sqlId, version }).strict().parse(value) };
    case "trucks": return { kind, ...inputs.trucks.extend({ id: sqlId, version }).strict().parse(value) };
    case "drivers": return { kind, ...inputs.drivers.extend({ id: sqlId, version }).strict().parse(value) };
  }
}

interface Field { name: string; column: string; type: string }
const addressFields: Field[] = [
  { name: "name", column: "C02", type: "nvarchar(200)" },
  { name: "address", column: "C21", type: "nvarchar(255)" },
  { name: "postalCode", column: "C22", type: "nvarchar(20)" },
  { name: "city", column: "C23", type: "nvarchar(100)" },
  { name: "country", column: "C24", type: "nvarchar(100)" },
];
const contactFields: Field[] = [
  { name: "phone", column: "C05", type: "nvarchar(30)" },
  { name: "email", column: "C06", type: "nvarchar(254)" },
];
// Only these local descriptors supply SQL identifiers; input supplies parameter values only.
const descriptors: Record<ReferenceKind, { table: string; fields: Field[] }> = {
  senders: { table: "Expediteurs", fields: [...addressFields, ...contactFields] },
  warehouses: { table: "Entrepots", fields: addressFields },
  trucks: { table: "Camions", fields: [
    { name: "registration", column: "C03", type: "nvarchar(30)" },
    { name: "name", column: "C02", type: "nvarchar(100)" },
    { name: "warehouseId", column: "EntrepotRattachementId", type: "int" },
  ] },
  drivers: { table: "Chauffeurs", fields: [
    { name: "lastName", column: "C02", type: "nvarchar(100)" },
    { name: "firstName", column: "C04", type: "nvarchar(100)" },
    ...contactFields, { name: "active", column: "C07", type: "bit" },
  ] },
};
const fingerprint = `CONVERT(varchar(64), HASHBYTES('SHA2_256', (
  SELECT r.* FOR JSON PATH, INCLUDE_NULL_VALUES, WITHOUT_ARRAY_WRAPPER
)), 2)`;

/** One SQL batch per CAS, with planning's global lock before resource/range locks.
 * External SQL writers must follow the same locking protocol. No audit or outbox is added.
 */
export class SqlReferenceManagement implements ReferenceManagementService {
  constructor(private readonly database: SqlReader) {}

  async current(kind: ReferenceKind, id: number): Promise<VersionedReference | null> {
    referenceKindSchema.parse(kind);
    sqlId.parse(id);
    const { table, fields } = descriptors[kind];
    const rows = await this.database.query(`SELECT r.Id AS id,
      ${fields.map((field) => `r.${field.column} AS [${field.name}]`).join(", ")},
      ${fingerprint} AS version FROM dbo.${table} r WHERE r.Id = @id`,
    [{ name: "id", kind: "int", value: id }]);
    return rows.length === 0 ? null : parseResource(kind, rows[0]);
  }

  async update(id: number, expectedVersion: string, input: ReferenceInput): Promise<ReferenceUpdateResult> {
    sqlId.parse(id);
    version.parse(expectedVersion);
    const kind = referenceKindSchema.parse(input.kind);
    const { kind: _kind, ...body } = input;
    const parsed = parseReferenceInput(kind, body);
    const { table, fields } = descriptors[kind];
    const values: Record<string, unknown> = parsed;
    const parameters: SqlParameter[] = [
      { name: "id", kind: "int", value: id },
      { name: "expectedVersion", kind: "text", value: expectedVersion },
      ...fields.map(({ name }): SqlParameter => {
        const value = values[name];
        if (typeof value === "string") return { name, kind: "text", value };
        if (typeof value === "boolean") return { name, kind: "int", value: value ? 1 : 0 };
        if (typeof value === "number" || value === null) return { name, kind: "int", value };
        throw new Error("Invalid reference value.");
      }),
    ];
    const converted = (field: Field) => `CONVERT(${field.type}, @${field.name})`;
    const guards = kind === "trucks" ? `
      ELSE IF @warehouseId IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM dbo.Entrepots WITH (UPDLOCK, HOLDLOCK) WHERE Id = @warehouseId
      ) SET @outcome = 'warehouse_missing';
      ELSE IF NOT EXISTS (SELECT r.EntrepotRattachementId FROM dbo.Camions r WHERE r.Id = @id
        INTERSECT SELECT @warehouseId) AND EXISTS (
        SELECT 1 FROM dbo.Tournees WITH (UPDLOCK, HOLDLOCK)
        WHERE CamionId = @id AND C19 IN (N'Planifiee', N'EnCours')
      ) SET @outcome = 'resource_busy';`
      : kind === "drivers" ? `
      ELSE IF @active = 0 AND EXISTS (SELECT 1 FROM dbo.Chauffeurs WHERE Id = @id AND C07 = 1)
        AND EXISTS (SELECT 1 FROM dbo.Tournees WITH (UPDLOCK, HOLDLOCK)
          WHERE ChauffeurId = @id AND C19 IN (N'Planifiee', N'EnCours'))
        SET @outcome = 'resource_busy';` : "";
    const rows = await this.database.query(`
      SET XACT_ABORT ON;
      BEGIN TRY
        BEGIN TRANSACTION;
        DECLARE @lock int, @actualVersion varchar(64), @outcome varchar(30);
        EXEC @lock = sys.sp_getapplock @Resource = N'R4T.Cockpit.TourPlanning.v1',
          @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
        IF @lock < 0 THROW 51020, N'Planning lock unavailable.', 1;
        SELECT @actualVersion = ${fingerprint}
          FROM dbo.${table} r WITH (UPDLOCK, HOLDLOCK) WHERE r.Id = @id;
        IF @actualVersion IS NULL SET @outcome = 'not_found';
        ELSE IF @actualVersion <> @expectedVersion SET @outcome = 'conflict';
        ELSE IF NOT EXISTS (
          SELECT ${fields.map((field) => `CONVERT(varbinary(max), r.${field.column})`).join(", ")}
          FROM dbo.${table} r WHERE r.Id = @id
          EXCEPT SELECT ${fields.map((field) => `CONVERT(varbinary(max), ${converted(field)})`).join(", ")}
        ) SET @outcome = 'unchanged';
        ${guards.replace(/;\s*$/, "")}
        ELSE
        BEGIN
          UPDATE dbo.${table} SET ${fields.map((field) => `${field.column} = ${converted(field)}`).join(", ")}
            WHERE Id = @id;
          SET @outcome = 'updated';
        END;
        IF @outcome IN ('updated', 'unchanged')
          SELECT @outcome AS outcome, r.Id AS id,
            ${fields.map((field) => `r.${field.column} AS [${field.name}]`).join(", ")},
            ${fingerprint} AS version FROM dbo.${table} r WHERE r.Id = @id;
        ELSE SELECT @outcome AS outcome;
        COMMIT TRANSACTION;
      END TRY
      BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
        THROW;
      END CATCH;`, parameters);
    const result = z.object({ outcome: z.enum([
      "updated", "unchanged", "not_found", "conflict", "warehouse_missing", "resource_busy",
    ]) }).parse(rows[0]);
    if (result.outcome !== "updated" && result.outcome !== "unchanged") return { outcome: result.outcome };
    const row = z.record(z.string(), z.unknown()).parse(rows[0]);
    const { outcome: _outcome, ...resource } = row;
    return { outcome: result.outcome, resource: parseResource(kind, resource) };
  }
}
