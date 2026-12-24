-- The ledger's users.version is independent of credential changes.
CREATE TABLE user_credentials (
  userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE
    CHECK(length(username) BETWEEN 3 AND 24 AND username NOT GLOB '*[^a-zA-Z0-9_]*'),
  passwordHash TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;

ALTER TABLE login_sessions ADD COLUMN credentialRevision INTEGER NOT NULL DEFAULT 0;

-- An older Worker can still serve an in-flight OTP request during deployment.
-- Only the current credential revision may open a session, including on rollback.
CREATE TRIGGER check_login_revision BEFORE INSERT ON login_sessions BEGIN
  SELECT RAISE(ABORT,'stale_login') WHERE NEW.credentialRevision <>
    coalesce((SELECT revision FROM user_credentials WHERE userId=NEW.userId),0);
END;

-- Existing OTPs keep their old purpose and cannot authorize a password change.
ALTER TABLE email_codes ADD COLUMN purpose TEXT NOT NULL DEFAULT 'legacy'
  CHECK(purpose IN ('legacy','signup','setup','reset','notice'));
ALTER TABLE email_codes ADD COLUMN targetId TEXT;
ALTER TABLE email_codes ADD COLUMN targetRevision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE email_codes ADD COLUMN grantExpiresAt INTEGER;

CREATE TABLE login_attempts (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  network TEXT NOT NULL,
  attemptedAt INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX attempts_by_account ON login_attempts(account,attemptedAt,network);
CREATE INDEX attempts_by_time ON login_attempts(attemptedAt);
