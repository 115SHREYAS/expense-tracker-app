import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarClock, ChevronRight } from "lucide-react";
import { useAmounts } from "../context/ledgerDisplay";
import api, { errorMessage } from "../lib/api";
import { type Plan, cycleFor } from "../lib/planning";
import { money, transactionDate, type Transaction } from "../lib/finance";
import { useResource } from "../lib/useResource";
import { Dialog, Notice, Pending } from "./UI";
import { PaymentDialog } from "./AddTransaction";

export type DueBill = Plan["bills"][number];

function MatchBill({
  bill,
  asOf,
  close,
  refresh,
  record,
}: {
  asOf: string;
  bill: DueBill;
  close: () => void;
  refresh: () => void;
  record: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const month = cycleFor(bill.due);
  const startDate = month.startDate;
  const endDate = asOf < month.endDate ? asOf : month.endDate;
  const params = new URLSearchParams({ startDate, endDate, matchAmount: String(bill.amountPaise / 100) });
  const load = useCallback(
    async () =>
      (
        await api.get<{ transactions: Transaction[]; total: number }>("/transactions", {
          params: { startDate, endDate, matchAmount: bill.amountPaise / 100, limit: 100 },
        })
      ).data,
    [startDate, endDate, bill.amountPaise],
  );
  const matches = useResource(load);
  const candidates =
    matches.data?.transactions.filter(
      (t) => !t.scheduleId && (t.kind === "EXPENSE" || t.kind === "TRANSFER"),
    ) ?? [];
  async function link(t: Transaction) {
    setBusy(true);
    try {
      await api.patch("/transactions/" + t.id, { scheduleId: bill.id, revision: t.revision });
      close();
      refresh();
    } catch (e) {
      setError(errorMessage(e, "Couldn’t link this payment. Check Activity and try again."));
      setBusy(false);
      matches.refresh();
    }
  }
  return (
    <Dialog title={bill.name} onClose={close} busy={busy}>
      <div className="form-stack">
        <p>
          <b>{money(bill.amountPaise / 100)}</b> due {transactionDate(bill.due)}. Linking an existing payment
          releases the reservation without adding a new entry.
        </p>
        {error && <Notice>{error}</Notice>}
        {!matches.data ? (
          <Pending {...matches} />
        ) : (
          <>
            {candidates.length ? (
              <h3>Payments of the same amount</h3>
            ) : (
              <p>No matching payment found in this calendar month.</p>
            )}
            {candidates.map((t) => (
              <div className="section-heading" key={t.id}>
                <div className="min-w-0 break-words">
                  <b>{t.description}</b>
                  <small>
                    {transactionDate(t.date)} · {t.account?.name ?? "Unassigned"} · {t.paymentMode}
                  </small>
                </div>
                <button className="button" disabled={busy} onClick={() => link(t)}>
                  Link payment
                </button>
              </div>
            ))}
            {matches.data.total > matches.data.transactions.length && (
              <p>
                Only the first 100 results were checked. Review the rest in Activity before recording another
                payment.
              </p>
            )}
            <button className="button primary" disabled={busy} onClick={record}>
              Record a new expense
            </button>
          </>
        )}
        <Link to={"/transactions?" + params} className="text-button">
          Check Activity
        </Link>
      </div>
    </Dialog>
  );
}

export default function BillReview({
  bill,
  asOf,
  refresh,
}: {
  bill: DueBill;
  asOf: string;
  refresh: () => void;
}) {
  const [step, setStep] = useState<"review" | "record" | null>(null);
  const { cash } = useAmounts();
  const close = () => setStep(null);
  return (
    <>
      <button className="bill-review" onClick={() => setStep("review")}>
        <span className="category-icon">
          <CalendarClock size={18} />
        </span>
        <span>
          {bill.name}
          <small>
            {bill.due === asOf
              ? "Due today"
              : (bill.due < asOf ? "Overdue · " : "Due ") + transactionDate(bill.due)}
          </small>
        </span>
        <b>{cash(bill.amountPaise)}</b>
        <ChevronRight size={17} />
      </button>
      {step === "review" &&
        (bill.due.slice(0, 7) > asOf.slice(0, 7) ? (
          <Dialog title={bill.name} onClose={close} busy={false}>
            <p>
              This bill is reserved for {transactionDate(bill.due)}. You can link payments dated in that
              calendar month from {transactionDate(cycleFor(bill.due).startDate)}.
            </p>
          </Dialog>
        ) : (
          <MatchBill
            asOf={asOf}
            bill={bill}
            close={close}
            refresh={refresh}
            record={() => setStep("record")}
          />
        ))}
      {step === "record" && <PaymentDialog bill={bill} onClose={close} onAdded={refresh} />}
    </>
  );
}
