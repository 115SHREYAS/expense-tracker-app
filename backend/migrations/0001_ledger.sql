-- Amounts are integer paise. Financial dates use YYYY-MM-DD, timestamps use UTC.
CREATE TABLE users (
 id TEXT PRIMARY KEY NOT NULL CHECK(id <> 'system'),
 email TEXT NOT NULL UNIQUE COLLATE NOCASE,
 createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 version INTEGER NOT NULL DEFAULT 0 CONSTRAINT fresh_revision CHECK(version >= 0)
) STRICT;
CREATE TABLE categories (
 id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'tag',
 scope TEXT NOT NULL DEFAULT 'system', isCustom INTEGER NOT NULL DEFAULT 0,
 UNIQUE(scope,name)
) STRICT;
CREATE TABLE categorization_rules (
 id TEXT PRIMARY KEY NOT NULL, scope TEXT NOT NULL DEFAULT 'system',
 keyword TEXT NOT NULL, categoryId TEXT NOT NULL REFERENCES categories(id),
 confidence REAL NOT NULL DEFAULT 0.8, createdFromUserEdit INTEGER NOT NULL DEFAULT 0,
 UNIQUE(scope,keyword,categoryId)
) STRICT;
CREATE TABLE accounts (
 id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL REFERENCES users(id),
 name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('BANK','CARD','CASH','WALLET','LOAN','INVESTMENT')),
 opening INTEGER, openedOn TEXT, CHECK((opening IS NULL) = (openedOn IS NULL)),
 UNIQUE(userId,name), UNIQUE(userId,id)
) STRICT;
CREATE TABLE card_statements (
 id TEXT PRIMARY KEY NOT NULL, accountId TEXT NOT NULL REFERENCES accounts(id),
 closing TEXT NOT NULL, due TEXT NOT NULL CHECK(due>=closing), total INTEGER NOT NULL,
 minimum INTEGER NOT NULL CHECK(minimum BETWEEN 0 AND total), UNIQUE(accountId,closing)
) STRICT;
CREATE TABLE schedules (
 id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL REFERENCES users(id),
 name TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), start TEXT NOT NULL,
 months INTEGER CHECK(months BETWEEN 1 AND 600)
) STRICT;
CREATE INDEX schedules_owner ON schedules(userId,start);
CREATE TABLE savings_goals (
 id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
 targetAmount INTEGER NOT NULL CHECK(targetAmount>0), targetDate TEXT, color TEXT NOT NULL,
 createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX goals_owner ON savings_goals(userId,createdAt);
CREATE TABLE budgets (
 id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL REFERENCES users(id),
 categoryId TEXT NOT NULL REFERENCES categories(id), amount INTEGER NOT NULL CHECK(amount>0),
 month INTEGER NOT NULL CHECK(month BETWEEN 1 AND 12), year INTEGER NOT NULL,
 createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 UNIQUE(userId,year,month,categoryId)
) STRICT;
CREATE TABLE transactions (
 id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL REFERENCES users(id),
 date TEXT NOT NULL, description TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
 type TEXT NOT NULL CHECK(type IN ('DEBIT','CREDIT')),
 paymentMode TEXT NOT NULL CHECK(paymentMode IN ('UPI','CASH','CARD','BANK')),
 source TEXT NOT NULL CHECK(source IN ('HDFC','SBI','MANUAL','CARD','GPAY')),
 hash TEXT NOT NULL, categoryId TEXT REFERENCES categories(id), isSplit INTEGER NOT NULL DEFAULT 0,
 kind TEXT NOT NULL CHECK(kind IN ('EXPENSE','INCOME','FRIEND','REVIEW','PENDING','REFUND','TRANSFER','SETTLEMENT','MATCHED')),
 revision INTEGER NOT NULL DEFAULT 1, previousKind TEXT,
 accountId TEXT, counterId TEXT, linkedId TEXT,
 app TEXT, reference TEXT, externalBill TEXT, batch TEXT, balance INTEGER,
 scheduleId TEXT REFERENCES schedules(id) ON DELETE SET NULL,
 createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 UNIQUE(userId,hash), UNIQUE(userId,externalBill), UNIQUE(userId,id),
 FOREIGN KEY(userId,accountId) REFERENCES accounts(userId,id),
 FOREIGN KEY(userId,counterId) REFERENCES accounts(userId,id),
 FOREIGN KEY(userId,linkedId) REFERENCES transactions(userId,id),
 CHECK(kind!='TRANSFER' OR (accountId IS NOT NULL AND counterId IS NOT NULL AND accountId<>counterId))
) STRICT;
CREATE INDEX entries_by_day ON transactions(userId,date,createdAt,id);
CREATE INDEX entries_by_account ON transactions(userId,accountId,date);
CREATE INDEX entries_by_reference ON transactions(userId,reference) WHERE reference IS NOT NULL;
CREATE INDEX entries_linked ON transactions(linkedId);
CREATE INDEX entries_schedule ON transactions(scheduleId);
CREATE TABLE goal_contributions (
 id TEXT PRIMARY KEY NOT NULL, goalId TEXT NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
 amount INTEGER NOT NULL CHECK(amount>0), note TEXT, date TEXT NOT NULL,
 createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 transactionId TEXT UNIQUE REFERENCES transactions(id)
) STRICT;
CREATE INDEX contributions_by_goal ON goal_contributions(goalId,date);
CREATE TABLE transaction_splits (
 id TEXT PRIMARY KEY NOT NULL, transactionId TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
 categoryId TEXT NOT NULL REFERENCES categories(id), amount INTEGER NOT NULL CHECK(amount>0),
 UNIQUE(transactionId,categoryId)
) STRICT;
CREATE TABLE claims (
 id TEXT PRIMARY KEY NOT NULL, transactionId TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
 person TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), UNIQUE(transactionId,person)
) STRICT;
CREATE TABLE settlements (
 transactionId TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
 claimId TEXT NOT NULL REFERENCES claims(id), amount INTEGER NOT NULL CHECK(amount>0),
 PRIMARY KEY(transactionId,claimId)
) STRICT;
CREATE INDEX settlements_by_claim ON settlements(claimId);
CREATE TRIGGER check_receipt BEFORE INSERT ON settlements BEGIN
 SELECT RAISE(ABORT,'invalid_receipt') WHERE NOT EXISTS(
   SELECT 1 FROM claims c JOIN transactions b ON b.id=c.transactionId
   JOIN transactions p ON p.userId=b.userId AND p.id=NEW.transactionId
   WHERE c.id=NEW.claimId AND b.id<>p.id AND p.kind='SETTLEMENT'
     AND c.amount >= NEW.amount + COALESCE((SELECT SUM(amount) FROM settlements WHERE claimId=c.id),0)
 );
END;

-- Signed amounts for reports. Split categories replace the parent's personal share.
CREATE VIEW spending AS
 SELECT t.userId,t.id,t.date,t.paymentMode,t.categoryId,
 (CASE t.kind WHEN 'REFUND' THEN -1 ELSE 1 END) *
 (t.amount - CASE WHEN t.kind='FRIEND' THEN 0 ELSE COALESCE((SELECT SUM(amount) FROM claims WHERE transactionId=t.id),0) END) value
 FROM transactions t WHERE t.kind IN ('EXPENSE','FRIEND','REFUND') AND t.isSplit=0
 UNION ALL SELECT t.userId,t.id,t.date,t.paymentMode,s.categoryId,
 CASE t.kind WHEN 'REFUND' THEN -s.amount ELSE s.amount END
 FROM transactions t JOIN transaction_splits s ON t.id=s.transactionId
 WHERE t.isSplit=1 AND t.kind IN ('EXPENSE','FRIEND','REFUND');
CREATE VIEW movements AS
 SELECT userId,id,date,accountId,kind,CASE type WHEN 'CREDIT' THEN amount ELSE -amount END value
 FROM transactions WHERE accountId IS NOT NULL AND kind NOT IN ('FRIEND','MATCHED','PENDING')
 UNION ALL SELECT userId,id,date,counterId,kind,CASE type WHEN 'CREDIT' THEN -amount ELSE amount END
 FROM transactions WHERE kind='TRANSFER';
