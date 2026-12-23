import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { Invalid } from "../src/services/domain";

export function access(team: string, audience: string, keys?: JWTVerifyGetKey) {
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) || !audience?.trim()) {
    return async (): Promise<string> => {
      throw new Invalid("Access is not configured", 503);
    };
  }
  const issuer = "https://" + team;
  const resolve = keys ?? createRemoteJWKSet(new URL(issuer + "/cdn-cgi/access/certs"));
  return async (assertion: string) => {
    try {
      const { payload } = await jwtVerify(assertion, resolve, {
        issuer,
        audience,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "iat", "sub", "email"],
      });
      if (
        payload.type !== "app" ||
        typeof payload.email !== "string" ||
        !payload.email.trim() ||
        typeof payload.sub !== "string" ||
        !payload.sub ||
        typeof payload.iat !== "number" ||
        payload.iat > Date.now() / 1000 + 30
      )
        throw new Error();
      return payload.email.trim().toLowerCase();
    } catch {
      throw new Invalid("Access session is invalid or expired", 401);
    }
  };
}
