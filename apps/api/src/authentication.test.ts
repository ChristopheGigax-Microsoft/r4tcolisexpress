import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createTokenVerifier } from "./authentication.js";
import { loadConfiguration } from "./config.js";

const tenantId = "00000000-0000-4000-8000-000000000001";
const clientId = "00000000-0000-4000-8000-000000000002";
const audience = "00000000-0000-4000-8000-000000000003";
let key: CryptoKey;
let verify: ReturnType<typeof createTokenVerifier>;

beforeAll(async () => {
  const keys = await generateKeyPair("RS256");
  key = keys.privateKey;
  const jwk = { ...await exportJWK(keys.publicKey), alg: "RS256", kid: "local-test" };
  verify = createTokenVerifier({ tenantId, audience, clientId, requiredScope: "Cockpit.Access" },
    createLocalJWKSet({ keys: [jwk] }));
});

async function token(overrides: Record<string, unknown> = {}) {
  return new SignJWT({
    tid: tenantId, oid: tenantId, azp: clientId, scp: "Cockpit.Access", roles: ["Operations"], ...overrides,
  }).setProtectedHeader({ alg: "RS256", kid: "local-test" })
    .setIssuer(`https://login.microsoftonline.com/${tenantId}/v2.0`)
    .setAudience(audience).setIssuedAt().setExpirationTime("5m").sign(key);
}

describe("Entra access-token validation", () => {
  it("accepts only signed access tokens with the configured scope, tenant and client", async () => {
    expect((await verify(await token())).roles).toEqual(["Operations"]);
    for (const overrides of [
      { tid: clientId }, { azp: audience }, { scp: "Other.Access" }, { oid: "not-an-id" },
    ]) await expect(verify(await token(overrides))).rejects.toThrow();
    await expect(verify("not-a-jwt")).rejects.toThrow();
  });

  it("rejects an ID token, wrong audience, expired token and missing expiration", async () => {
    await expect(verify(await token({ scp: undefined }))).rejects.toThrow();
    const base = { tid: tenantId, oid: tenantId, azp: clientId, scp: "Cockpit.Access" };
    const signed = (claims: Record<string, unknown>) => new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "local-test" }).sign(key);
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      ...base, iss: `https://login.microsoftonline.com/${tenantId}/v2.0`,
      aud: audience, iat: now, exp: now + 60,
    };
    await expect(verify(await signed({ ...claims, aud: clientId }))).rejects.toThrow();
    await expect(verify(await signed({ ...claims, exp: now - 60 }))).rejects.toThrow();
    await expect(verify(await signed({ ...claims, exp: undefined }))).rejects.toThrow();
  });
});

describe("configuration", () => {
  it("requires a real SQL target and rejects partial Entra configuration", () => {
    expect(() => loadConfiguration({})).toThrow("SQL_SERVER");
    const sql = { SQL_SERVER: "example.database.fabric.microsoft.com", SQL_DATABASE: "example" };
    expect(loadConfiguration(sql).auth).toBeNull();
    expect(() => loadConfiguration({ ...sql, ENTRA_TENANT_ID: tenantId })).toThrow("incomplète");
    expect(() => loadConfiguration({ ...sql, SQL_SERVER: "server,1433" })).toThrow("SQL_SERVER");
  });
});
