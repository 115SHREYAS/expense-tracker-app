-- CreateEnum
CREATE TYPE "Treatment" AS ENUM ('EXPENSE', 'INCOME', 'FRIEND', 'SETTLEMENT', 'TRANSFER', 'REFUND', 'REVIEW', 'PENDING', 'MATCHED');

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('BANK', 'CARD', 'CASH', 'WALLET', 'INVESTMENT', 'LOAN');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TransactionSource" ADD VALUE 'CARD';
ALTER TYPE "TransactionSource" ADD VALUE 'GPAY';

BEGIN;

-- DropIndex
DROP INDEX "categories_name_key";

-- DropIndex
DROP INDEX "transactions_hash_key";

-- DropIndex
DROP INDEX "transactions_hash_idx";

-- DropIndex
DROP INDEX "categorization_rules_keyword_category_id_key";

-- AlterTable
ALTER TABLE "savings_goals" ALTER COLUMN "target_amount" SET DATA TYPE DECIMAL(14,2);

-- AlterTable
ALTER TABLE "goal_contributions" ADD COLUMN     "transaction_id" TEXT,
ALTER COLUMN "amount" SET DATA TYPE DECIMAL(14,2);

-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "scope" TEXT NOT NULL DEFAULT 'system';

-- AlterTable
ALTER TABLE "transactions" ADD COLUMN     "account_id" TEXT,
ADD COLUMN     "app" TEXT,
ADD COLUMN     "balance" DECIMAL(14,2),
ADD COLUMN     "batch" TEXT,
ADD COLUMN     "counter_id" TEXT,
ADD COLUMN     "external_bill" TEXT,
ADD COLUMN     "kind" "Treatment",
ADD COLUMN     "linked_id" TEXT,
ADD COLUMN     "previous_kind" "Treatment",
ADD COLUMN     "reference" TEXT,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "schedule_id" TEXT,
ALTER COLUMN "amount" SET DATA TYPE DECIMAL(14,2);

-- AlterTable
ALTER TABLE "categorization_rules" ADD COLUMN     "scope" TEXT NOT NULL DEFAULT 'system';

-- AlterTable
ALTER TABLE "budgets" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(14,2);

-- AlterTable
ALTER TABLE "transaction_splits" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(14,2);

-- Keep historical rows and IDs. Ambiguous movements remain visible for review.
UPDATE transactions t SET kind = CASE
    WHEN t.is_split AND t.amount <> COALESCE((SELECT SUM(s.amount) FROM transaction_splits s WHERE s.transaction_id=t.id),0)
      THEN 'REVIEW'::"Treatment"
    WHEN EXISTS (SELECT 1 FROM categories c WHERE c.id = t.category_id
       AND c.name IN ('Transfer','ATM Withdrawal','Investment')) THEN 'REVIEW'::"Treatment"
    WHEN t.type = 'DEBIT' THEN 'EXPENSE'::"Treatment"
    WHEN EXISTS (SELECT 1 FROM categories c WHERE c.id = t.category_id AND c.name='Salary') THEN 'INCOME'::"Treatment"
    ELSE 'REVIEW'::"Treatment" END;
ALTER TABLE transactions ALTER COLUMN kind SET NOT NULL;
-- These records had no reliable owner in earlier releases.
UPDATE categorization_rules SET scope = 'legacy' WHERE created_from_user_edit;
UPDATE categories SET scope = 'legacy' WHERE is_custom;

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AccountType" NOT NULL,
    "opening" DECIMAL(14,2),
    "opened_on" DATE,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_statements" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "closing" DATE NOT NULL,
    "due" DATE NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "minimum" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "card_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claims" (
    "id" TEXT NOT NULL,
    "transaction_id" TEXT NOT NULL,
    "person" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlements" (
    "transaction_id" TEXT NOT NULL,
    "claim_id" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "settlements_pkey" PRIMARY KEY ("transaction_id","claim_id")
);

-- CreateTable
CREATE TABLE "schedules" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "start" DATE NOT NULL,
    "months" INTEGER,

    CONSTRAINT "schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_user_id_name_key" ON "accounts"("user_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "card_statements_account_id_closing_key" ON "card_statements"("account_id", "closing");

-- CreateIndex
CREATE UNIQUE INDEX "claims_transaction_id_person_key" ON "claims"("transaction_id", "person");

-- CreateIndex
CREATE INDEX "settlements_claim_id_idx" ON "settlements"("claim_id");

-- CreateIndex
CREATE INDEX "schedules_user_id_idx" ON "schedules"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "goal_contributions_transaction_id_key" ON "goal_contributions"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "categories_scope_name_key" ON "categories"("scope", "name");

-- CreateIndex
CREATE INDEX "transactions_user_id_account_id_date_idx" ON "transactions"("user_id", "account_id", "date");

-- CreateIndex
CREATE INDEX "transactions_linked_id_idx" ON "transactions"("linked_id");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_user_id_hash_key" ON "transactions"("user_id", "hash");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_user_id_external_bill_key" ON "transactions"("user_id", "external_bill");

-- CreateIndex
CREATE UNIQUE INDEX "categorization_rules_scope_keyword_category_id_key" ON "categorization_rules"("scope", "keyword", "category_id");

-- AddForeignKey
ALTER TABLE "goal_contributions" ADD CONSTRAINT "goal_contributions_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_counter_id_fkey" FOREIGN KEY ("counter_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_linked_id_fkey" FOREIGN KEY ("linked_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_statements" ADD CONSTRAINT "card_statements_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claims" ADD CONSTRAINT "claims_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;
