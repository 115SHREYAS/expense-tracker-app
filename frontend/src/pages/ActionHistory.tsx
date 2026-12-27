import { useCallback, useState } from "react";
import { useLocation, Link } from "react-router-dom";
import { useAuth } from "../context/useAuth";
import { Notice, Pending } from "../components/UI";
import api, { errorMessage } from "../lib/api";
import { useResource } from "../lib/useResource";

interface Action {
  id: string;
  grantId: string;
  active: number;
  client: string;
  callback: string;
  state: string;
  createdAt: number;
  decidedAt: number;
  undoneAt: number;
  fingerprint: string;
  receipt?: { id: string; kind: string }[];
  proposal: {
    kind: string;
    description: string;
    amountPaise: number;
    personalPaise: number;
    date: string;
    account?: string;
    category?: string;
    paymentMode?: string;
    reference?: string;
    months?: number;
    match?: string;
    shares?: { person: string; amountPaise: number }[];
  }[];
}
const money = (p: number) => (p / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });
const time = (n: number) => new Date(n * 1000).toLocaleString();
export default function ActionHistory() {
  const { user } = useAuth();
  const id = new URLSearchParams(useLocation().search).get("action");
  const history = useResource(
    useCallback(
      async () => (await api.get<Action[]>("/connected-apps/actions", { params: { action: id } })).data,
      [id],
    ),
  );
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  async function decide(a: Action, decision: string) {
    if (
      decision === "undo" &&
      !confirm("Remove all eligible creations in this batch? Existing matches stay unchanged.")
    )
      return;
    set(true);
    fail("");
    try {
      await api.post("/connected-apps/actions/" + a.id, {
        owner: user?.id,
        decision,
        fingerprint: a.fingerprint,
      });
      history.refresh();
    } catch (e) {
      fail(errorMessage(e, "Couldn’t complete this request. Refresh and check its status."));
    } finally {
      set(false);
    }
  }
  if (!history.data) return <Pending failed={history.failed} refresh={history.refresh} />;
  if (!id && !history.data.length) return null;
  const now = Date.now() / 1000;
  return (
    <section className="my-6 space-y-3">
      <h2>Review and history</h2>
      <p>
        Signed in as <bdi>{user?.email}</bdi>. Review each item before approving the whole batch. No money
        moves.
      </p>
      {error && <Notice>{error}</Notice>}
      {id && !history.data.some((a) => a.id === id) && (
        <Notice>This action isn’t available for this account.</Notice>
      )}
      {history.data.map((a, i) => {
        const pending = a.state === "pending",
          expired = pending && a.createdAt + 900 <= now;
        return (
          <details
            key={a.id}
            open={id ? a.id === id : i === 0 && pending}
            className="panel p-4 space-y-3 break-words"
          >
            <summary className="cursor-pointer">
              <strong>{expired ? "Expired" : a.state}</strong> · {a.proposal.length} item(s) ·{" "}
              {time(a.createdAt)} · {a.callback}
            </summary>
            <p className="muted">
              From <bdi>{a.client}</bdi> · Connection {a.grantId.slice(0, 8)}{" "}
              {a.decidedAt && " · Decided " + time(a.decidedAt)}{" "}
              {a.undoneAt && " · Undone " + time(a.undoneAt)}
            </p>
            {a.proposal.map((x, n) => {
              const r = a.receipt?.[n];
              return (
                <div className="border-t border-[var(--line)] pt-3" key={n}>
                  <p>
                    <strong>
                      {n + 1}. {x.kind === "monthly" ? "Monthly reminder" : "Expense"} ·{" "}
                      {money(x.amountPaise)}
                    </strong>{" "}
                    · {x.date}
                  </p>
                  <p>
                    Description · <bdi>{x.description}</bdi>
                  </p>
                  {x.kind === "monthly" ? (
                    <p>{x.months ? x.months + " months" : "Ongoing"} · All accounts · No automatic posting</p>
                  ) : (
                    <>
                      <p>
                        Account · <bdi>{x.account}</bdi> · {x.paymentMode}
                      </p>
                      <p>
                        Category · <bdi>{x.category}</bdi>
                      </p>
                      {x.reference && (
                        <p>
                          Reference · <bdi>{x.reference}</bdi>
                        </p>
                      )}
                      <p>
                        Personal {money(x.personalPaise)} · Shared {money(x.amountPaise - x.personalPaise)}
                      </p>
                      {x.shares?.map((s) => (
                        <p key={s.person}>
                          <bdi>{s.person}</bdi> owes {money(s.amountPaise)}
                        </p>
                      ))}
                    </>
                  )}
                  {x.match ? (
                    <p>
                      <a className="text-button" href={x.match}>
                        Possible existing match
                      </a>{" "}
                      · Skipped. No changes to this payment or shares.
                    </p>
                  ) : (
                    r &&
                    a.state === "posted" && (
                      <Link
                        className="text-button"
                        to={
                          r.kind === "monthly" ? "/schedules" : "/transactions?id=" + encodeURIComponent(r.id)
                        }
                      >
                        Verify {r.kind === "monthly" ? "schedule" : "in Activity"}
                      </Link>
                    )
                  )}
                </div>
              );
            })}
            {pending && !expired && !!a.active && (
              <>
                <p>Expires {time(a.createdAt + 900)}</p>
                <div className="actions">
                  <button className="button" disabled={busy} onClick={() => decide(a, "cancel")}>
                    Cancel draft
                  </button>
                  <button className="button primary" disabled={busy} onClick={() => decide(a, "approve")}>
                    Approve and save these items
                  </button>
                </div>
              </>
            )}
            {a.state === "posted" &&
              !!a.active &&
              a.decidedAt + 86400 > now &&
              a.receipt?.some((r) => r.kind !== "existing") && (
                <button className="button danger" disabled={busy} onClick={() => decide(a, "undo")}>
                  Undo these creations
                </button>
              )}
          </details>
        );
      })}
    </section>
  );
}
