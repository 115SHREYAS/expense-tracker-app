import { useState } from "react";
import api from "../lib/api";
import { useResource } from "../lib/useResource";
import { Notice, Pending } from "../components/UI";
import { useAuth } from "../context/useAuth";

interface Feed {
  preferences: {
    weekly: number;
    unusual: number;
    reminders: number;
    hour: number;
    lead: number;
    grantId: string;
  } | null;
  inbox: { title: string; message: string; url: string; created: number }[];
}
const load = async () => (await api.get<Feed>("/connected-apps/reports")).data;
export default function ReportSettings({ apps }: { apps: { name: string; callback: string; id: string }[] }) {
  const { user } = useAuth();
  const feed = useResource(load);
  const [status, set] = useState("");
  const [busy, wait] = useState(false);
  if (!feed.data) return <Pending failed={feed.failed} refresh={feed.refresh} />;
  const { preferences: p, inbox } = feed.data;
  return (
    <section className="mt-6 space-y-4">
      <div className="section-heading">
        <h2>Reports and reminders</h2>
        <button className="text-button" onClick={feed.refresh}>
          Check inbox
        </button>
      </div>
      {inbox.length ? (
        <ul className="divide-y divide-[var(--line)]">
          {inbox.map((x, i) => (
            <li key={i} className="py-3">
              <a className="text-button" href={x.url}>
                {x.title}
              </a>
              <p>
                <bdi>{x.message}</bdi>
              </p>
              <small className="muted">
                {new Date(x.created).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
              </small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Your inbox is empty. Reports appear only here.</p>
      )}
      {status && <Notice>{status}</Notice>}
      {apps.length > 0 && (
        <details className="panel p-5">
          <summary className="cursor-pointer">
            {p ? "Manage scheduled reports" : "Set up scheduled reports"}
          </summary>
          <form
            className="mt-4 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              wait(true);
              const data = new FormData(e.currentTarget);
              const settings = {
                owner: user?.id,
                grantId: data.get("grantId"),
                weekly: data.has("weekly"),
                unusual: data.has("unusual"),
                reminders: data.has("reminders"),
                hour: Number(data.get("hour")),
                lead: Number(data.get("lead")),
              };
              try {
                await api.post("/connected-apps/reports", settings);
                set(
                  settings.weekly || settings.reminders || settings.unusual
                    ? "Delivery preferences saved."
                    : "Scheduled delivery stopped.",
                );
                feed.refresh();
              } catch {
                set("Couldn’t save. Check the connection and try again.");
              } finally {
                wait(false);
              }
            }}
          >
            <p>
              Choose one active connection. Reports cover all accounts and stop when it expires or
              disconnects. Clear all options and save to stop earlier.
            </p>
            <label className="block">
              Connection
              <select required name="grantId" defaultValue={p?.grantId} className="block w-full">
                {apps.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.callback} · {a.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex gap-2">
              <input type="checkbox" name="weekly" defaultChecked={!!p?.weekly} />
              Previous Monday–Sunday spending, once a week
            </label>
            <label className="flex gap-2">
              <input type="checkbox" name="unusual" defaultChecked={!!p?.unusual} />
              Payments at least twice your 90-day average
            </label>
            <label className="flex gap-2">
              <input type="checkbox" name="reminders" defaultChecked={!!p?.reminders} />
              Upcoming card bills and monthly plans
            </label>
            <div className="flex flex-wrap gap-4">
              <label>
                Check daily at (IST)
                <select className="block" name="hour" defaultValue={p?.hour ?? 9}>
                  {Array.from({ length: 24 }, (_, i) => (
                    <option value={i} key={i}>
                      {String(i).padStart(2, "0")}:00
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Days before due date
                <input
                  className="block"
                  type="number"
                  min="0"
                  max="14"
                  step="1"
                  name="lead"
                  required
                  defaultValue={p?.lead ?? 3}
                />
              </label>
            </div>
            <button className="button primary" disabled={busy}>
              Save delivery preferences
            </button>
          </form>
        </details>
      )}
    </section>
  );
}
