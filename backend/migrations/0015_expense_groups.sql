CREATE TABLE expense_groups (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  nameKey TEXT NOT NULL,
  members TEXT NOT NULL,
  UNIQUE(userId, nameKey)
) STRICT;

CREATE TABLE expense_group_bills (
  transactionId TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  groupId TEXT NOT NULL REFERENCES expense_groups(id) ON DELETE CASCADE
) STRICT;
CREATE INDEX expense_group_bills_group_id_idx ON expense_group_bills(groupId);
