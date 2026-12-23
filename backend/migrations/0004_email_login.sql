-- Fresh public signup only opens accounts that proved ownership with this login flow.
ALTER TABLE users ADD COLUMN emailVerifiedAt INTEGER;

-- Keep keyed recipient/IP identifiers for rolling send quotas, never the code.
CREATE TABLE email_codes (
  id TEXT PRIMARY KEY, recipient TEXT NOT NULL, network TEXT NOT NULL,
  proof TEXT, issuedAt INTEGER NOT NULL DEFAULT (unixepoch()),
  delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered IN (0,1)),
  remaining INTEGER NOT NULL DEFAULT 5 CHECK (remaining BETWEEN 0 AND 5),
  consumedBy TEXT
) STRICT;
CREATE INDEX codes_by_recipient ON email_codes(recipient,issuedAt);
CREATE INDEX codes_by_network ON email_codes(network,issuedAt);
CREATE INDEX codes_by_time ON email_codes(issuedAt);

CREATE TABLE login_sessions (
  digest TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expiresAt INTEGER NOT NULL
) STRICT;
CREATE INDEX session_expiry ON login_sessions(expiresAt);
CREATE INDEX sessions_by_user ON login_sessions(userId);
