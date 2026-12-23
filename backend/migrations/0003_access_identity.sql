-- A verified public signup cannot claim a pre-existing ledger by email.
-- Private installations and the local demo keep their pre-provisioned rows.
ALTER TABLE users ADD COLUMN accessSubject TEXT;
CREATE UNIQUE INDEX users_access_subject ON users(accessSubject) WHERE accessSubject IS NOT NULL;
