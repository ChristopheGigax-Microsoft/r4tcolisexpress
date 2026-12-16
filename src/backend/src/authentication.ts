import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import type { AuthenticationConfiguration } from "./config.js";

export interface Principal {
  objectId: string;
  tenantId: string;
  roles: string[];
}

export type TokenVerifier = (token: string) => Promise<Principal>;

/** An identity-service failure is not an invalid employee credential. */
export class AuthenticationUnavailableError extends Error {}

/** Verifies Entra v2 delegated access tokens, including scope and SPA client. */
export function createTokenVerifier(
  configuration: AuthenticationConfiguration,
  keySource: JWTVerifyGetKey = createRemoteJWKSet(
    new URL(`https://login.microsoftonline.com/${configuration.tenantId}/discovery/v2.0/keys`),
    { timeoutDuration: 5_000, cooldownDuration: 30_000 },
  ),
): TokenVerifier {
  return async (token) => {
    let result;
    try {
      result = await jwtVerify(token, keySource, {
      issuer: `https://login.microsoftonline.com/${configuration.tenantId}/v2.0`,
      audience: configuration.audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "tid", "oid", "scp", "azp"],
      clockTolerance: 5,
      });
    } catch (error) {
      if (error instanceof errors.JOSEError &&
          !(error instanceof errors.JWKSTimeout) &&
          !(error instanceof errors.JWKSInvalid) &&
          !(error instanceof errors.JWKInvalid)) {
        throw error;
      }
      throw new AuthenticationUnavailableError("Entra signing keys are unavailable.");
    }
    const claims = z.object({
      tid: z.literal(configuration.tenantId),
      oid: z.uuid(),
      azp: z.literal(configuration.clientId),
      scp: z.string(),
      roles: z.array(z.string()).default([]),
    }).parse(result.payload);
    if (!claims.scp.split(" ").includes(configuration.requiredScope)) {
      throw new Error("Required API scope missing");
    }
    return { objectId: claims.oid, tenantId: claims.tid, roles: claims.roles };
  };
}
