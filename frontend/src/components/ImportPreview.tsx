import { money, transactionDate, treatments } from "../lib/finance";
import type { Result } from "../lib/imports";

export default function ImportPreview({ preview }: { preview: Result }) {
  return (
    <>
      <p>
        {preview.imported} new · {preview.duplicates} duplicates · {preview.review} to review ·{" "}
        {preview.possible} pending
      </p>
      {preview.sample.map((t, i) => (
        <div className="sample" key={i}>
          <span>
            {t.description}
            <small>
              {[transactionDate(t.date), t.paymentMode, t.app, treatments[t.kind]]
                .filter(Boolean)
                .join(" · ")}
            </small>
            {t.reference && <small>Ref. {t.reference}</small>}
          </span>
          <b className="whitespace-nowrap">
            {t.type === "CREDIT" ? "+" : "−"}
            {money(t.amount)}
          </b>
        </div>
      ))}
    </>
  );
}
