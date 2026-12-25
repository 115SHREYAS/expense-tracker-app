import { z } from "zod";
import { createHash } from "node:crypto";
import { amount, day, dateKey, decimal, Invalid, label, today } from "./domain";
import { inferPaymentMode } from "./merchant";

// GPAY remains readable for existing clients and their original repeat-import keys.
export const source = z.enum(["HDFC", "SBI", "CARD", "UPI", "GPAY"]);
type Feed = z.infer<typeof source>;

export const bankSource = source.extract(["HDFC", "SBI"]);
export const bankRow = z.strictObject({
  date: day,
  description: z.string().trim().min(1).max(500),
  reference: z.string().trim().max(160).default(""),
  amount,
  type: z.enum(["CREDIT", "DEBIT"]),
  balance: decimal.optional(),
});

export function bankHash({ date, description, reference, amount, type }: z.infer<typeof bankRow>) {
  return createHash("sha256")
    .update(
      [
        dateKey(date),
        description.toLowerCase().replace(/\s+/g, " ").trim(),
        reference.toLowerCase().trim(),
        amount.toFixed(2),
        type,
      ].join("|"),
    )
    .digest("hex");
}

export function accountForImport(input: unknown, first: string, last: string) {
  const data = z.strictObject({ name: label, opening: decimal, openedOn: day }).parse(input);
  const now = today();
  if (first.slice(0, 7) !== now.slice(0, 7) || last > now)
    throw new Invalid("Use payments from this month through today.");
  if (dateKey(data.openedOn) > first)
    throw new Invalid("Choose a start date on or before the first payment.");
  return data;
}

export function acceptsAccount(feed: Feed, type: string) {
  if (feed === "CARD") return type === "CARD";
  if (feed === "HDFC" || feed === "SBI") return type === "BANK";
  return type === "BANK" || type === "CARD" || type === "WALLET";
}

export function paymentDetails(
  feed: Feed,
  description: string,
  app?: string,
): {
  paymentMode: ReturnType<typeof inferPaymentMode>;
  app: string | null;
} {
  if (feed === "UPI" || feed === "GPAY")
    return { paymentMode: "UPI", app: feed === "GPAY" ? "Google Pay" : app || null };
  const paymentMode =
    feed === "CARD" && !/\bUPI\b/i.test(description) ? "CARD" : inferPaymentMode(description);
  return { paymentMode, app: null };
}

// The UPI template is a manual batch. Its app label is separate from payment identity.
export function storedSource(feed: Feed) {
  return feed === "UPI" ? "MANUAL" : feed;
}

export function checkNearby(feed: Feed, existing: string) {
  return (
    feed !== existing && (feed === "UPI" || feed === "GPAY" || existing === "GPAY" || existing === "MANUAL")
  );
}
