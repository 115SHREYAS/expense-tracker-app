INSERT OR IGNORE INTO users(id,email) VALUES ('demo','demo@local.invalid');
UPDATE users SET emailVerifiedAt=unixepoch() WHERE id='demo' AND email='demo@local.invalid';
