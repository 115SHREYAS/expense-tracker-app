-- OAuth clients are public. A registration alone has no access to any ledger.
CREATE TABLE mcp_clients (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, redirects TEXT NOT NULL,
 refresh INTEGER NOT NULL, createdAt INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX mcp_clients_age ON mcp_clients(createdAt);

-- One row per owner approval. Only digests of opaque credentials are stored.
CREATE TABLE mcp_grants (
 id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 clientId TEXT NOT NULL REFERENCES mcp_clients(id), redirect TEXT NOT NULL,
 resource TEXT NOT NULL, scope TEXT NOT NULL CHECK(scope='spending:read'),
 challenge TEXT NOT NULL, codeHash TEXT UNIQUE, accessHash TEXT UNIQUE, refreshHash TEXT UNIQUE,
 createdAt INTEGER NOT NULL DEFAULT (unixepoch()), expiresAt INTEGER NOT NULL,
 accessExpiresAt INTEGER, lastUsedAt INTEGER,
 lastTool TEXT CHECK(lastTool IN ('summarize_spending','find_payments'))
) STRICT;
CREATE INDEX mcp_owner ON mcp_grants(userId);
CREATE INDEX mcp_client ON mcp_grants(clientId);
CREATE INDEX mcp_expiry ON mcp_grants(expiresAt);

CREATE TABLE mcp_used_refresh (
 digest TEXT PRIMARY KEY, grantId TEXT NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE
) STRICT;
CREATE INDEX mcp_family ON mcp_used_refresh(grantId);
CREATE TRIGGER mcp_rotate AFTER UPDATE OF refreshHash ON mcp_grants
WHEN OLD.refreshHash IS NOT NULL BEGIN
 INSERT INTO mcp_used_refresh VALUES(OLD.refreshHash, OLD.id);
END;
CREATE TRIGGER mcp_password_reset AFTER UPDATE OF revision ON user_credentials BEGIN
 DELETE FROM mcp_grants WHERE userId=NEW.userId;
END;
