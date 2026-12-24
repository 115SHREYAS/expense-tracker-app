import { argon2id } from "@noble/hashes/argon2";
import { randomBytes, timingSafeEqual } from "node:crypto";

// Only accept this version and cost. Database contents must never control memory use.
const cost = { m: 19456, t: 2, p: 1, dkLen: 32, version: 0x13 };
const prefix = "$argon2id$v=19$m=19456,t=2,p=1$";
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/=+$/, "");

export function hashPassword(password: string) {
  const salt = randomBytes(16);
  return prefix + encode(salt) + "$" + encode(argon2id(password, salt, cost));
}

export function matchesPassword(password: string, hash: string | null) {
  const parts = hash?.startsWith(prefix)
    ? /^([a-zA-Z0-9+/]{22})\$([a-zA-Z0-9+/]{43})$/.exec(hash.slice(prefix.length))
    : null;
  // Missing users and OTP-only accounts still incur the same expensive computation.
  const salt = parts ? Buffer.from(parts[1], "base64") : randomBytes(16);
  const expected = parts ? Buffer.from(parts[2], "base64") : randomBytes(32);
  return timingSafeEqual(argon2id(password, salt, cost), expected) && !!parts;
}
