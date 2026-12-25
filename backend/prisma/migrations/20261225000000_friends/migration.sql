CREATE TABLE "friends" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "name_key" TEXT NOT NULL
);
CREATE UNIQUE INDEX "friends_user_id_name_key_key" ON "friends"("user_id", "name_key");
