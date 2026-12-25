import { json, Router } from "express";
import { createHash, randomUUID } from "node:crypto";
import multer from "multer";
import * as XLSX from "xlsx";
import { z } from "zod";
import { authenticate, type AuthRequest } from "../middleware/auth";
import { HdfcParser } from "../parsers/hdfc-parser";
import { SbiParser } from "../parsers/sbi-parser";
import { type ParsedTransaction } from "../parsers/base-parser";
import { accountAllowed } from "../services/classify";
import { categorize, rulesFor } from "../services/categorization";
import {
  acceptsAccount,
  accountForImport,
  bankHash,
  bankRow,
  bankSource,
  checkNearby,
  paymentDetails,
  source as feed,
  storedSource,
} from "../services/imports";
import { amount, dateKey, day, Invalid, label, paise, write, type Db } from "../services/ledger";
import type { Prisma, Treatment } from "../generated/prisma/client";

import { bankRange } from "../services/reconciliation";

async function saveRange(db: Db, range: ReturnType<typeof bankRange>) {
  if (range)
    await db.bankRange.createMany({
      data: [{ ...range, firstDay: day.parse(range.firstDay), lastDay: day.parse(range.lastDay) }],
      skipDuplicates: true,
    });
}

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function readTemplate(buffer: Buffer) {
  const book = XLSX.read(buffer, { type: "buffer", raw: true });
  const records = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { raw: false, defval: "" });
  return records.map((row, i) => {
    const parsed = z
      .object({
        Date: day,
        Description: label,
        Amount: amount,
        Type: z.enum(["CREDIT", "DEBIT"]),
        Reference: z.string().trim().max(160).default(""),
        App: z.string().trim().max(128).optional(),
      })
      .safeParse(row);
    if (!parsed.success)
      throw new Invalid("Check row " + (i + 2) + ". Use the CSV template and YYYY-MM-DD dates.");
    const { App: app, ...fields } = parsed.data;
    const { Date: date, Description: description, Amount: value, Type: type, Reference: reference } = fields;
    return { date, description, amount: value, type, reference, app, hash: digest(JSON.stringify(fields)) };
  });
}

const accountStatement = z.strictObject({ source: bankSource, rows: z.array(bankRow).min(1).max(5000) });

// Keep only parsed rows for the preview. Recompute duplicate decisions under the
// owner's lock at commit, so edits since preview cannot silently change the plan.
async function prepareAccount(db: Db, userId: string, batch: string, input: unknown) {
  const { source, rows } = accountStatement.parse(input);
  const dates = rows.map((r) => dateKey(r.date)).sort();
  const plan = await prepare(
    db,
    userId,
    batch,
    source,
    rows.map((r) => ({ ...r, hash: bankHash(r) })),
    batch,
  );
  return {
    ...plan,
    fingerprint: digest(JSON.stringify(plan.items)),
    first: dates[0],
    last: dates[dates.length - 1],
  };
}

router.post("/account/preview", authenticate, json({ limit: "10mb" }), async (req: AuthRequest, res) => {
  const userId = req.userId!,
    batch = randomUUID();
  const result = await write(userId, async (db) => {
    const plan = await prepareAccount(db, userId, batch, req.body);
    await db.accountPreview.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await db.accountPreview.create({
      data: {
        id: batch,
        userId,
        payload: JSON.stringify(req.body),
        digest: plan.fingerprint,
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    return plan.result;
  });
  res.set("Cache-Control", "private, no-store").json(result);
});

router.post("/account/:batch/commit", authenticate, json(), async (req: AuthRequest, res) => {
  const userId = req.userId!,
    batch = z.uuid().parse(req.params.batch);
  await write(userId, async (db) => {
    const job = await db.accountPreview.findFirst({
      where: { id: batch, userId, expiresAt: { gt: new Date() } },
    });
    if (!job) throw new Invalid("Preview expired. Preview this statement again.", 404);
    if (job.payload === null) return;
    const plan = await prepareAccount(db, userId, batch, JSON.parse(job.payload));
    if (job.digest !== plan.fingerprint)
      throw new Invalid("Activity changed. Preview this statement again.", 409);
    const account = accountForImport(req.body, plan.first, plan.last);
    await db.account.create({ data: { ...account, id: batch, userId, type: "BANK" } });
    await db.transaction.createMany({ data: plan.items });
    await saveRange(db, plan.result.range);
    await db.accountPreview.update({ where: { id: batch }, data: { payload: null } });
  });
  res.json({ batch });
});

router.post("/:source", authenticate, upload.single("file"), async (req: AuthRequest, res) => {
  const source = feed.parse(String(req.params.source).toUpperCase());
  if (!req.file) throw new Invalid("Choose a statement");
  const userId = req.userId!,
    accountId = label.parse(req.body.accountId);
  const buffer = req.file.buffer;
  let rows: (ParsedTransaction & { app?: string })[];
  try {
    rows =
      source === "SBI"
        ? await new SbiParser().parseAsync(buffer, { password: req.body.password })
        : source === "HDFC"
          ? new HdfcParser().parse(buffer)
          : readTemplate(buffer);
  } catch (error) {
    if (error instanceof Invalid) throw error;
    throw new Invalid("Could not read this file. Check its format and password.");
  }
  if (!rows.length || rows.length > 10000) throw new Invalid("Use a statement with 1 to 10,000 payments");
  const preview = req.body.preview === "true";
  const batch = randomUUID();
  const result = await write(userId, async (db) => {
    await accountAllowed(db, userId, accountId);
    const account = await db.account.findUniqueOrThrow({ where: { id: accountId } });
    if (!acceptsAccount(source, account.type))
      throw new Invalid("Choose the account that funded this payment");
    const plan = await prepare(db, userId, accountId, source, rows, batch);
    if (!preview && plan.items.length) await db.transaction.createMany({ data: plan.items });
    if (!preview) await saveRange(db, plan.result.range);
    return { ...plan.result, preview };
  });
  res.json(result);
});

async function prepare(
  db: Db,
  userId: string,
  accountId: string,
  source: z.infer<typeof feed>,
  rows: (ParsedTransaction & { app?: string })[],
  batch: string,
) {
  const rules = await rulesFor(userId, db);
  const existing = await db.transaction.findMany({
    where: { userId, OR: [{ accountId }, { accountId: null }, { counterId: accountId }] },
    select: {
      hash: true,
      reference: true,
      type: true,
      amount: true,
      date: true,
      description: true,
      accountId: true,
      counterId: true,
      source: true,
    },
  });
  const hashes = new Set(existing.map((t) => t.hash));
  const signatures = new Map<string, Set<string>>();
  const transfers = new Set<string>();
  const otherFeeds = new Set<string>();
  for (const t of existing) {
    if (t.counterId === accountId) {
      transfers.add(
        [t.date.toISOString().slice(0, 10), t.type === "CREDIT" ? "DEBIT" : "CREDIT", paise(t.amount)].join(
          "|",
        ),
      );
      continue;
    }
    // A UPI app and a bank can describe the same payment differently.
    if (t.accountId === accountId && checkNearby(source, t.source)) {
      otherFeeds.add([dateKey(t.date), t.type, paise(t.amount)].join("|"));
    }
    const key = [
      t.date.toISOString().slice(0, 10),
      t.type,
      paise(t.amount),
      t.description.trim().toLowerCase(),
    ].join("|");
    const sources = signatures.get(key) ?? new Set<string>();
    sources.add(t.reference && t.accountId ? t.source : "unknown");
    signatures.set(key, sources);
  }
  const references = new Set(
    existing.filter((t) => t.reference).map((t) => [t.reference, t.type, paise(t.amount)].join("|")),
  );
  const occurrences = new Map<string, number>();
  const items: Prisma.TransactionCreateManyInput[] = [];
  let possible = 0;
  for (const r of rows) {
    amount.parse(r.amount);
    const identity = [accountId, source, r.hash].join("|");
    const index = occurrences.get(identity) ?? 0;
    occurrences.set(identity, index + 1);
    const hash = digest(identity + "|" + index);
    if (hashes.has(hash)) continue;
    const refKey = [r.reference, r.type, paise(r.amount)].join("|");
    const signature = [
      r.date.toISOString().slice(0, 10),
      r.type,
      paise(r.amount),
      r.description.trim().toLowerCase(),
    ].join("|");
    const sources = signatures.get(signature);
    const ambiguous = sources && (!r.reference || sources.size !== 1 || !sources.has(source));
    const nearby = [-1, 0, 1].some((offset) => {
      const date = dateKey(new Date(r.date.getTime() + offset * 86400000));
      const key = [date, r.type, paise(r.amount)].join("|");
      return otherFeeds.has(key) || transfers.has(key);
    });
    const uncertain =
      hashes.has(r.hash) ||
      index > 0 ||
      ambiguous ||
      nearby ||
      Boolean(r.reference && references.has(refKey));
    if (uncertain) possible++;
    const match = categorize(r.description, rules);
    const { paymentMode, app } = paymentDetails(source, r.description, r.app);
    const needsReview =
      /REVERS|REFUND|CARD PAYMENT|BILLPAY|CASHBACK|SETTLE|REIMBURS|ATM|CASH WDL|CASH WITHDRAWAL/i.test(
        r.description,
      ) ||
      ["ATM Withdrawal", "Investment", "Transfer"].includes(match?.category.name ?? "") ||
      (paymentMode === "UPI" && !match);
    const kind: Treatment = uncertain
      ? "PENDING"
      : needsReview
        ? "REVIEW"
        : r.type === "CREDIT"
          ? match?.category.name === "Salary"
            ? "INCOME"
            : "REVIEW"
          : "EXPENSE";
    items.push({
      ...r,
      reference: r.reference || null,
      hash,
      accountId,
      source: storedSource(source),
      userId,
      kind,
      paymentMode,
      categoryId: match?.categoryId,
      app,
      batch,
    });
    if (r.reference) references.add(refKey);
  }
  const range = bankRange(
    accountId,
    source,
    rows.map((r) => ({
      date: dateKey(r.date),
      amount: paise(r.amount),
      balance: r.balance == null ? null : paise(r.balance),
      type: r.type,
      reference: r.reference,
      description: r.description,
    })),
  );
  const result = {
    range,
    total: rows.length,
    imported: items.length,
    duplicates: rows.length - items.length,
    possible,
    review: items.filter((t) => t.kind === "REVIEW").length,
    batch,
    sample: items
      .slice(0, 8)
      .map(({ description, amount, type, kind, paymentMode, app, date, reference }) => ({
        description,
        amount,
        type,
        kind,
        paymentMode,
        app,
        date: dateKey(new Date(date)),
        reference,
      })),
  };
  return { items, result };
}
export default router;
