CREATE TABLE expense_groups (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  members TEXT NOT NULL,
  UNIQUE(user_id, name_key)
);

CREATE TABLE expense_group_bills (
  transaction_id TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES expense_groups(id) ON DELETE CASCADE
);
CREATE INDEX expense_group_bills_group_id_idx ON expense_group_bills(group_id);
