ALTER TABLE accounts ADD COLUMN verified_on DATE,
 ADD COLUMN verified_balance DECIMAL(14,2),
 ADD COLUMN verified_digest TEXT;

CREATE TABLE bank_ranges (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
 source TEXT NOT NULL,
 first_day DATE NOT NULL,
 last_day DATE NOT NULL,
 opening DECIMAL(14,2) NOT NULL,
 balance DECIMAL(14,2) NOT NULL
);
CREATE INDEX bank_ranges_account ON bank_ranges(account_id,last_day);
