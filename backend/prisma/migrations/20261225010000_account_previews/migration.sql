CREATE TABLE "account_previews" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "payload" TEXT,
  "digest" TEXT NOT NULL
);
CREATE INDEX "account_previews_expires_at_idx" ON "account_previews"("expires_at");
