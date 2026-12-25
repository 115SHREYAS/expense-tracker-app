-- A null accountId reserves the batch UUID for a bank account created at commit.
-- Keep the ownership FK and preserve outstanding previews for existing accounts.
ALTER TABLE import_chunks RENAME TO previous_chunks;
ALTER TABLE imports RENAME TO previous_imports;
CREATE TABLE imports (
 id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL REFERENCES users(id),
 accountId TEXT, source TEXT NOT NULL, version INTEGER NOT NULL,
 total INTEGER NOT NULL CHECK(total BETWEEN 1 AND 5000),
 received INTEGER NOT NULL DEFAULT 0 CHECK(received BETWEEN 0 AND total),
 committed INTEGER NOT NULL DEFAULT 0,
 created INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK(accountId IS NOT NULL OR source IN ('HDFC','SBI')),
 FOREIGN KEY(userId,accountId) REFERENCES accounts(userId,id)
) STRICT;
CREATE TABLE import_chunks (
 job TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
 offset INTEGER NOT NULL, digest TEXT NOT NULL, rows TEXT NOT NULL,
 result TEXT NOT NULL, PRIMARY KEY(job,offset)
) STRICT;
INSERT INTO imports SELECT * FROM previous_imports;
INSERT INTO import_chunks SELECT * FROM previous_chunks;
DROP TABLE previous_chunks;
DROP TABLE previous_imports;
CREATE INDEX imports_expiry ON imports(created);
