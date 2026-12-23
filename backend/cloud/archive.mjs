import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { verify, reconcile } from "./migrate.mjs";

// A versioned envelope. The random key lives separately from exports.
const header = Buffer.from("LEDGER1");
export function seal(data, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(gzipSync(data)), cipher.final()]);
  return Buffer.concat([header, nonce, cipher.getAuthTag(), ciphertext]);
}
export function open(data, key) {
  if (!data.subarray(0, header.length).equals(header)) throw new Error("Unknown backup format");
  const i = header.length;
  const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(i, i + 12));
  cipher.setAAD(header);
  cipher.setAuthTag(data.subarray(i + 12, i + 28));
  return gunzipSync(Buffer.concat([cipher.update(data.subarray(i + 28)), cipher.final()])).toString("utf8");
}
export function rehearse(sql) {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=OFF;");
    db.exec(sql);
    db.exec("PRAGMA foreign_keys=ON;");
    return { counts: verify(db), report: reconcile(db) };
  } finally {
    db.close();
  }
}
