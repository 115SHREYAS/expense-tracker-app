import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { Invalid } from "../src/services/domain";

export type Identity = { email: string; subject: string };
const address = z.email({ pattern: z.regexes.html5Email }).max(254);

export function access(team: string, audience: string, keys?: JWTVerifyGetKey) {
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) || !audience?.trim()) {
    return async (): Promise<Identity> => {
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
        payload.email_verified === false ||
        typeof payload.sub !== "string" ||
        !payload.sub.trim() ||
        typeof payload.iat !== "number" ||
        payload.iat > Date.now() / 1000 + 30
      )
        throw new Error();
      const email = address.parse(payload.email.trim().toLowerCase());
      return { email, subject: issuer + "/" + payload.sub };
    } catch {
      throw new Invalid("Access session is invalid or expired", 401);
    }
  };
}
