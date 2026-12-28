ALTER TABLE users ADD COLUMN startDay INTEGER NOT NULL DEFAULT 1 CHECK(startDay BETWEEN 1 AND 31);
-- Replace the inline UNIQUE constraint. Keep every legacy key and timestamp.
CREATE TABLE cycle_budgets (
 id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL REFERENCES users(id),
 categoryId TEXT NOT NULL REFERENCES categories(id), amount INTEGER NOT NULL CHECK(amount>0),
 month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12), year INTEGER NOT NULL,
 createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 startDay INTEGER NOT NULL DEFAULT 1 CHECK(startDay BETWEEN 1 AND 31),
 UNIQUE(userId,year,month,startDay,categoryId)
) STRICT;
INSERT INTO cycle_budgets(id,userId,categoryId,amount,month,year,createdAt)
 SELECT id,userId,categoryId,amount,month,year,createdAt FROM budgets;
DROP TABLE budgets;
ALTER TABLE cycle_budgets RENAME TO budgets;
