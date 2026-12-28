import { Link } from "react-router-dom";
import { useAmounts } from "../context/ledgerDisplay";
import { daysBetween, dates, type Plan } from "../lib/planning";
import { transactionDate } from "../lib/finance";

export default function Allowance({ plan: p }: { plan: Plan }) {
  const { cash } = useAmounts();
  const length = daysBetween(p.cycle.startDate, p.cycle.endDate) + 1;
  const query = new URLSearchParams({ startDate: p.cycle.startDate, endDate: p.asOf });
  const deficit = p.availablePaise < 0;
  return (
    <section className="allowance numbers">
      <div className="section-heading">
        <h2>{deficit ? "Cycle shortfall" : "Safe to spend"}</h2>
        <Link className="text-button" to="/plan">
          {dates(p.cycle)}
        </Link>
      </div>
      <strong className="available" style={{ color: deficit ? "var(--danger)" : undefined }}>
        {p.dailyPaise === null && !deficit ? "—" : cash(Math.abs(p.availablePaise))}
      </strong>
      <p>
        {p.dailyPaise === null ? (
          "Record income to see a daily estimate."
        ) : (
          <>
            <b>{cash(p.dailyPaise)} per day</b> ·{" "}
            {p.daysLeft === 1 ? "Last day" : p.daysLeft + " days including today"}
          </>
        )}
      </p>
      <div className="cycle-days" aria-hidden="true">
        {Array.from({ length }, (_, i) => (
          <i
            key={i}
            className={i === length - p.daysLeft ? "today" : i < length - p.daysLeft ? "elapsed" : ""}
          />
        ))}
      </div>
      <p className="muted">
        Day {length - p.daysLeft + 1} of {length} · Estimate after bills and savings
      </p>
      <details>
        <summary>How this is calculated</summary>
        <dl>
          <div>
            <dt>
              <Link to={"/transactions?kind=INCOME&" + query}>Income received</Link>
            </dt>
            <dd>{cash(p.incomePaise)}</dd>
          </div>
          <div>
            <dt>
              <Link to={"/transactions?scope=spending&" + query}>Less personal spending after refunds</Link>
            </dt>
            <dd>{cash(p.personalPaise)}</dd>
          </div>
          <div>
            <dt>
              <Link to="/schedules">Less unpaid plans</Link>
            </dt>
            <dd>{cash(p.commitmentsPaise)}</dd>
          </div>
          {p.bills.map((b) => (
            <div className="muted" key={b.id + b.due}>
              <dt>
                {b.name} · due {transactionDate(b.due)}
              </dt>
              <dd>{cash(b.amountPaise)}</dd>
            </div>
          ))}
          <div>
            <dt>
              <Link to="/goals">Less savings</Link>
            </dt>
            <dd>{cash(p.savingsPaise)}</dd>
          </div>
          <div className="muted">
            <dt>Already set aside</dt>
            <dd>{cash(p.contributedPaise)}</dd>
          </div>
          <div className="muted">
            <dt>Still needed this cycle</dt>
            <dd>{cash(p.neededPaise)}</dd>
          </div>
        </dl>
        <p>
          Based on entries through {transactionDate(p.asOf)}. Only your share counts. Repayments, transfers
          and card payoffs are excluded. Link paid bills to their plan to clear the reservation, including
          overdue bills due this cycle.
        </p>
        <p>
          Savings include deposits and any amount still needed to meet this cycle’s quotas. The daily amount
          divides the positive balance by days left and rounds down to the paise. No opening balance or
          expected salary is included.
        </p>
      </details>
      {p.pending + p.review > 0 && (
        <p className="muted">
          {p.pending} pending and {p.review} needing review are excluded. The estimate may change.
        </p>
      )}
    </section>
  );
}
