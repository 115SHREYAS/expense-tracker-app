-- Older Workers only understand the fixed base scope. New permissions require a fresh code.
ALTER TABLE mcp_grants ADD COLUMN approved TEXT NOT NULL DEFAULT 'spending:read';

-- Keep owner audit history on disconnect. The originating id is never reassigned.
CREATE TABLE mcp_actions (
 id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 grantId TEXT NOT NULL, client TEXT NOT NULL, callback TEXT NOT NULL,
 requestId TEXT NOT NULL, fingerprint TEXT NOT NULL, proposal TEXT NOT NULL,
 ledgerVersion INTEGER NOT NULL, approved TEXT NOT NULL, receipt TEXT,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','cancelled','posted','undone')),
 createdAt INTEGER NOT NULL DEFAULT(unixepoch()), decidedAt INTEGER, undoneAt INTEGER,
 UNIQUE(grantId,requestId)
) STRICT;
CREATE INDEX mcp_history ON mcp_actions(userId,createdAt);
CREATE TRIGGER mcp_cancel_pending AFTER DELETE ON mcp_grants BEGIN
 UPDATE mcp_actions SET state='cancelled',decidedAt=unixepoch() WHERE grantId=OLD.id AND state='pending';
END;
CREATE TRIGGER mcp_limit_pending AFTER UPDATE OF approved ON mcp_grants WHEN OLD.approved<>NEW.approved BEGIN
 UPDATE mcp_actions SET state='cancelled',decidedAt=unixepoch() WHERE grantId=OLD.id AND state='pending';
END;
