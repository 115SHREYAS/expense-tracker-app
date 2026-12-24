import { DurableObject } from "cloudflare:workers";
import { hashPassword, matchesPassword } from "./password-hash";

// Internal RPC only. Keep expensive synchronous work out of the HTTP Worker.
// One object serializes password operations for this small deployment. No storage.
export class PasswordHasher extends DurableObject {
  hash(password: string) {
    return hashPassword(password);
  }
  matches(password: string, hash: string | null) {
    return matchesPassword(password, hash);
  }
}

export function passwordService(binding: DurableObjectNamespace<PasswordHasher>) {
  return {
    hash: (password: string) => binding.getByName("passwords").hash(password),
    matches: (password: string, hash: string | null) =>
      binding.getByName("passwords").matches(password, hash),
  };
}
