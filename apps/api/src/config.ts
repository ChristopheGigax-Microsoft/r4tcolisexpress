import { z } from "zod";

const optionalText = z.preprocess(
  (value) => value === "" ? undefined : value,
  z.string().trim().min(1).optional(),
);

const environmentSchema = z.object({
  SQL_SERVER: z.string().trim().min(1).regex(/^[a-zA-Z0-9.-]+$/),
  SQL_DATABASE: z.string().trim().min(1),
  SQL_PORT: z.coerce.number().int().min(1).max(65535).default(1433),
  SQL_AUTH_MODE: z.enum(["azure-cli", "default"]).default("azure-cli"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default("127.0.0.1"),
  ENTRA_TENANT_ID: optionalText,
  ENTRA_API_AUDIENCE: optionalText,
  ENTRA_SPA_CLIENT_ID: optionalText,
  ENTRA_REQUIRED_SCOPE: z.string().trim().min(1).default("Cockpit.Access"),
  COCKPIT_RUN_ENABLED: z.enum(["true", "false"]).default("false"),
  COCKPIT_TRAVEL_MINUTES: z.coerce.number().int().min(1).max(120).default(8),
  COCKPIT_SERVICE_MINUTES: z.coerce.number().int().min(1).max(120).default(4),
  COCKPIT_WINDOW_MINUTES: z.coerce.number().int().min(1).max(120).default(10),
});

export interface AuthenticationConfiguration {
  tenantId: string;
  audience: string;
  clientId: string;
  requiredScope: string;
}

export interface Configuration {
  sql: { server: string; database: string; port: number; authMode: "azure-cli" | "default" };
  port: number;
  host: string;
  auth: AuthenticationConfiguration | null;
  simulation: { travelMs: number; serviceMs: number; windowMs: number } | null;
}

/** Rejects absent SQL settings and partial auth configuration; no data fallback. */
export function loadConfiguration(environment: NodeJS.ProcessEnv): Configuration {
  const parsed = environmentSchema.safeParse(environment);
  if (!parsed.success) {
    throw new Error(`Configuration invalide : ${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}`);
  }
  const env = parsed.data;
  const present = [env.ENTRA_TENANT_ID, env.ENTRA_API_AUDIENCE, env.ENTRA_SPA_CLIENT_ID];
  if (present.some(Boolean) && !present.every(Boolean)) {
    throw new Error("Configuration Entra incomplète : tenant, audience API et client SPA requis.");
  }
  let auth: AuthenticationConfiguration | null = null;
  if (env.ENTRA_TENANT_ID && env.ENTRA_API_AUDIENCE && env.ENTRA_SPA_CLIENT_ID) {
    if (!z.uuid().safeParse(env.ENTRA_TENANT_ID).success ||
        !z.uuid().safeParse(env.ENTRA_API_AUDIENCE).success ||
        !z.uuid().safeParse(env.ENTRA_SPA_CLIENT_ID).success) {
      throw new Error("Identifiants tenant/API/client Entra invalides : UUID requis.");
    }
    auth = {
      tenantId: env.ENTRA_TENANT_ID,
      audience: env.ENTRA_API_AUDIENCE,
      clientId: env.ENTRA_SPA_CLIENT_ID,
      requiredScope: env.ENTRA_REQUIRED_SCOPE,
    };
  }
  if (env.COCKPIT_RUN_ENABLED === "true" && !auth) {
    throw new Error("Le parcours Cockpit requiert une configuration Entra complète.");
  }
  return {
    sql: { server: env.SQL_SERVER, database: env.SQL_DATABASE, port: env.SQL_PORT, authMode: env.SQL_AUTH_MODE },
    port: env.PORT,
    host: env.HOST,
    auth,
    simulation: env.COCKPIT_RUN_ENABLED === "true" ? {
      travelMs: env.COCKPIT_TRAVEL_MINUTES * 60_000,
      serviceMs: env.COCKPIT_SERVICE_MINUTES * 60_000,
      windowMs: env.COCKPIT_WINDOW_MINUTES * 60_000,
    } : null,
  };
}
