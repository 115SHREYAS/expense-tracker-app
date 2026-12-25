import { z } from "zod";
import { inferPaymentMode } from "./merchant";

// GPAY remains readable for existing clients and their original repeat-import keys.
export const source = z.enum(["HDFC", "SBI", "CARD", "UPI", "GPAY"]);
type Feed = z.infer<typeof source>;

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
