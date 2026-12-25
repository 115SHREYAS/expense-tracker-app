ALTER TABLE accounts ADD COLUMN verifiedOn TEXT;
ALTER TABLE accounts ADD COLUMN verifiedBalance INTEGER;
ALTER TABLE accounts ADD COLUMN verifiedDigest TEXT;

CREATE TABLE bank_ranges (
 id TEXT PRIMARY KEY NOT NULL,
 accountId TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 source TEXT NOT NULL,
 firstDay TEXT NOT NULL,
 lastDay TEXT NOT NULL,
 opening INTEGER NOT NULL,
 balance INTEGER NOT NULL
) STRICT;
CREATE INDEX bank_ranges_account ON bank_ranges(accountId,lastDay);
