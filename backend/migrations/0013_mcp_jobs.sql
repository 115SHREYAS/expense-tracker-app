CREATE TABLE mcp_jobs (
 id TEXT PRIMARY KEY, grantId TEXT NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE,
 userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 input TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'working' CHECK(status IN ('working','completed','cancelled','failed')),
 created INTEGER NOT NULL, updated INTEGER NOT NULL, expires INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0, available INTEGER NOT NULL, lease TEXT, output TEXT
) STRICT;
CREATE INDEX mcp_jobs_ready ON mcp_jobs(status,available);
CREATE INDEX mcp_jobs_grant ON mcp_jobs(grantId,created);
CREATE INDEX mcp_jobs_expiry ON mcp_jobs(expires);

-- One owner-controlled delivery schedule. The assistant cannot enable it.
CREATE TABLE mcp_preferences (
 userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 grantId TEXT NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE,
 revision TEXT NOT NULL, weekly INTEGER NOT NULL, unusual INTEGER NOT NULL, reminders INTEGER NOT NULL,
 hour INTEGER NOT NULL, lead INTEGER NOT NULL, available INTEGER NOT NULL
) STRICT;
CREATE INDEX mcp_preferences_ready ON mcp_preferences(available);
CREATE INDEX mcp_preferences_grant ON mcp_preferences(grantId);
CREATE TABLE mcp_inbox (
 userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 event TEXT NOT NULL, title TEXT NOT NULL, message TEXT NOT NULL, url TEXT NOT NULL,
 created INTEGER NOT NULL, PRIMARY KEY(userId,event)
) STRICT;
CREATE INDEX mcp_inbox_recent ON mcp_inbox(userId,created);
