-- Only opaque request identities and owner-scoped links. No alert content.
CREATE TABLE capture_requests (
 userId TEXT NOT NULL,
 hash TEXT NOT NULL,
 transactionId TEXT NOT NULL,
 PRIMARY KEY(userId,hash),
 FOREIGN KEY(userId,transactionId) REFERENCES transactions(userId,id) ON DELETE CASCADE
) STRICT;
CREATE INDEX captures_by_payment ON capture_requests(userId,transactionId);
