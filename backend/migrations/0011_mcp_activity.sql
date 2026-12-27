-- Keep the legacy lastTool constraint and old grants intact.
ALTER TABLE mcp_grants ADD COLUMN recentTool TEXT;
