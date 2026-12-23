-- A preview has no effect on spending. Each chunk fits in a single D1 value.
CREATE TABLE imports (
 id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL REFERENCES users(id),
 accountId TEXT NOT NULL, source TEXT NOT NULL, version INTEGER NOT NULL,
 total INTEGER NOT NULL CHECK(total BETWEEN 1 AND 5000),
 received INTEGER NOT NULL DEFAULT 0 CHECK(received BETWEEN 0 AND total),
 committed INTEGER NOT NULL DEFAULT 0,
 created INTEGER NOT NULL DEFAULT(unixepoch()),
 FOREIGN KEY(userId,accountId) REFERENCES accounts(userId,id)
) STRICT;
CREATE INDEX imports_expiry ON imports(created);
CREATE TABLE import_chunks (
 job TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
 offset INTEGER NOT NULL, digest TEXT NOT NULL, rows TEXT NOT NULL,
 result TEXT NOT NULL, PRIMARY KEY(job,offset)
) STRICT;
