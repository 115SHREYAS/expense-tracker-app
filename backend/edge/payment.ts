import { Invalid } from "../src/services/domain";
import type { Ledger } from "./db";

// Compare tokens as strings. Never turn a leading-zero bank reference into a number.
export function reliable(reference: string | null) {
  const token = reference?.trim().toUpperCase();
  return token && /^[A-Z0-9][A-Z0-9-]{5,31}$/.test(token) && /[1-9]/.test(token) ? token : null;
}

type Candidate = {
  id: string;
  kind: string;
  amount: number;
  reference: string | null;
  nearby: number;
  captured: number;
};

export async function existingPayment(
  l: Ledger,
  account: string,
  type: string,
  amount: number,
  day: string,
  reference: string | null,
  captured: boolean,
) {
  const token = reliable(reference);
  const rows = await l.rows<Candidate>(
    `SELECT id,kind,amount,reference,abs(julianday(date)-julianday(?))<=1 nearby,
       EXISTS (SELECT 1 FROM capture_requests c WHERE c.userId=t.userId AND c.transactionId=t.id) captured
     FROM transactions t WHERE userId=? AND accountId=? AND type=? AND kind NOT IN ('FRIEND','MATCHED')
     AND (upper(trim(reference))=? OR (amount=? AND date BETWEEN date(?,'-1 day') AND date(?,'+1 day')))`,
    day,
    l.user,
    account,
    type,
    token,
    amount,
    day,
    day,
  );
  const same = rows.filter((r) => token && reliable(r.reference) === token);
  if (same.length === 1 && same[0].amount === amount && same[0].kind !== "PENDING") return same[0].id;
  // Either side may be the alert. Do not merge two weak purchases or
  // interfere with ordinary repeated manual entries unrelated to capture.
  if (same.length || rows.some((r) => (captured || r.captured) && r.nearby && (!token || !reliable(r.reference))))
    throw new Invalid(
      "Possible duplicate. Check Activity and match the existing payment or correct the details.",
      422,
    );
}
