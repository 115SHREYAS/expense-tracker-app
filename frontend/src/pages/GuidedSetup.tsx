import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { useAuth } from "../context/useAuth";
import { useAmounts } from "../context/ledgerDisplay";
import { getPlan, dates } from "../lib/planning";
import { getLedger, transactionDate } from "../lib/finance";
import { readPreference, writePreference } from "../lib/quickEntry";
import { useResource } from "../lib/useResource";
import { Pending } from "../components/UI";
import CycleSettings from "../components/CycleSettings";
import { PaymentDialog } from "../components/AddTransaction";
import { Editor } from "./Workspace";
import { GoalEditor } from "./Goals";
import "./GuidedSetup.css";

async function load() {
  const [plan, ledger] = await Promise.all([getPlan(), getLedger()]);
  return { plan, ledger };
}
type Step = "accounts" | "income" | "schedules" | "goal";
function Row({
  done,
  n,
  title,
  description,
  children,
}: {
  done: boolean;
  n: number;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <li>
      <span className={done ? "checked" : ""}>
        {done ? (
          <>
            <Check size={18} />
            <span className="sr-only">Complete</span>
          </>
        ) : (
          n
        )}
      </span>
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
        {children}
      </div>
    </li>
  );
}

export default function GuidedSetup() {
  const { user } = useAuth();
  const { cash, hidden } = useAmounts();
  const state = useResource(load);
  const [step, setStep] = useState<Step | null>(null);
  const key = "confirmed-start-day:" + user?.id;
  const [confirmed, confirm] = useState(() => Number(readPreference(key)));
  if (!state.data) return <Pending {...state} />;
  const { plan: p, ledger: l } = state.data;
  const complete = [
    p.cycle.startDay !== 1 || confirmed === 1,
    !!l.accounts.length,
    p.incomePaise > 0,
    !!l.schedules.length,
    !!p.goals.length,
  ];
  const count = complete.filter(Boolean).length;
  function close() {
    setStep(null);
  }
  function saved() {
    close();
    state.refresh();
  }
  return (
    <div className="guided">
      <div className="guide-summary panel">
        <p className="muted">{dates(p.cycle)}</p>
        <h1>Set up your month</h1>
        <p>Each step saves separately. Skip any step and come back from the account menu.</p>
        <div className="guide-meter" aria-hidden="true">
          {complete.map((done, i) => (
            <i key={i} className={done ? "checked" : ""} />
          ))}
        </div>
        <p role="status">{count} of 5 complete</p>
        {complete[2] && (
          <div className="guide-total">
            <h2>{p.availablePaise < 0 ? "Cycle shortfall" : "Safe to spend"}</h2>
            <strong>{cash(Math.abs(p.availablePaise))}</strong>
            <p>Through {transactionDate(p.asOf)}, after recorded spending, unpaid bills and savings.</p>
          </div>
        )}
        <Link
          to="/"
          className={count === 5 ? "button primary" : "button"}
          onClick={() => writePreference("balance-setup-skipped:" + user?.id, "yes")}
        >
          Go to Overview
        </Link>
      </div>
      <ol>
        <Row
          n={1}
          done={complete[0]}
          title="Choose your salary day"
          description={"Your month starts on day " + p.cycle.startDay + ". Keep day 1 for calendar months."}
        >
          <CycleSettings
            plan={p}
            refresh={state.refresh}
            confirm={(day) => {
              writePreference(key, String(day));
              confirm(day);
            }}
          />
        </Row>
        <Row
          n={2}
          done={complete[1]}
          title="Add your main account"
          description={
            complete[1]
              ? l.accounts.map((a) => a.name).join(" · ")
              : "Choose where you pay from. You can set the opening balance later."
          }
        >
          {complete[1] ? (
            <Link to="/accounts" className="text-button">
              Manage accounts
            </Link>
          ) : (
            <button className="text-button" onClick={() => setStep("accounts")}>
              Add account
            </button>
          )}
        </Row>
        <Row
          n={3}
          done={complete[2]}
          title="Record income received"
          description={
            complete[2]
              ? cash(p.incomePaise) + " received this cycle."
              : "Use a posted salary or other income. If you import a statement, check Activity first to avoid counting it twice."
          }
        >
          {complete[2] ? (
            <Link
              className="text-button"
              to={"/transactions?kind=INCOME&startDate=" + p.cycle.startDate + "&endDate=" + p.asOf}
            >
              Review income
            </Link>
          ) : (
            <div className="actions">
              <button className="text-button" onClick={() => setStep("income")}>
                Record income
              </button>
              <Link className="text-button" to="/upload">
                Import statement
              </Link>
            </div>
          )}
        </Row>
        <Row
          n={4}
          done={complete[3]}
          title="Reserve upcoming bills"
          description={
            complete[3]
              ? cash(p.commitmentsPaise) + " unpaid this cycle."
              : "Add recurring rent, subscriptions or EMIs. Link each payment once it posts."
          }
        >
          <button className="text-button" onClick={() => setStep("schedules")}>
            {complete[3] ? "Add another bill" : "Add recurring bill"}
          </button>
        </Row>
        <Row
          n={5}
          done={complete[4]}
          title="Set a savings goal"
          description={
            complete[4]
              ? cash(p.savingsPaise) + " reserved this cycle."
              : "Include a target date to calculate how much to set aside each cycle."
          }
        >
          {complete[4] ? (
            <Link className="text-button" to="/goals">
              Review savings goals
            </Link>
          ) : (
            <button className="text-button" onClick={() => setStep("goal")}>
              Add goal
            </button>
          )}
        </Row>
      </ol>
      {hidden && <p className="muted">Show amounts to edit your setup.</p>}
      {(step === "accounts" || step === "schedules") && (
        <Editor edit={{ kind: step }} close={close} saved={saved} />
      )}
      {step === "income" && (
        <PaymentDialog
          incomeCycle={{ startDate: p.cycle.startDate, endDate: p.asOf }}
          onClose={close}
          onAdded={saved}
        />
      )}
      {step === "goal" && <GoalEditor closeGoalForm={close} onSaved={saved} />}
    </div>
  );
}
