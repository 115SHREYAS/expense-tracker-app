import ReportSettings from "./ReportSettings";
import ActionHistory from "./ActionHistory";
import { useCallback, useState } from "react";
import { Copy, RefreshCw } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { Brand, Notice, Pending } from "../components/UI";
import { useAuth } from "../context/useAuth";
import api from "../lib/api";
import { useResource } from "../lib/useResource";

const permissions: Record<string, string> = {
  "expenses:create": "Draft expenses",
  "splits:create": "Include shared bill amounts",
  "recurring:create": "Draft monthly reminders",
};
interface AppInfo {
  name: string;
  callback: string;
  scope: string;
}
interface Connection extends AppInfo {
  id: string;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
  lastTool: string | null;
}
const loadApps = async () => (await api.get<Connection[]>("/connected-apps")).data;
const when = (seconds: number) => new Date(seconds * 1000).toLocaleString();
const endpoint = window.location.origin + "/mcp";

export function ConnectedApps() {
  const { user } = useAuth();
  const apps = useResource(loadApps);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function disconnect(app: Connection) {
    if (
      !window.confirm(
        "Disconnect " +
          app.callback +
          "? This stops future access. The app may keep information it already received.",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api.delete("/connected-apps/" + app.id);
      apps.refresh();
    } catch {
      setError("Couldn’t disconnect the app. Refresh to check its access and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-2xl mx-auto">
      <div className="page-heading">
        <h1>Connected Apps</h1>
        <button className="text-button" onClick={apps.refresh}>
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>
      <Link className="text-button" to="/insights">
        Compare spending and check bills
      </Link>
      {error && <Notice>{error}</Notice>}
      <ActionHistory key={JSON.stringify(apps.data)} />
      {!apps.data ? (
        <Pending failed={apps.failed} refresh={apps.refresh} />
      ) : apps.data.length === 0 ? (
        <p className="muted">No apps have access to your spending.</p>
      ) : (
        <ul className="divide-y divide-[var(--line)]">
          {apps.data.map((app) => (
            <li key={app.id} className="py-5 space-y-2">
              <div className="section-heading">
                <div className="min-w-0 break-all">
                  <h2>
                    <bdi>{app.name}</bdi>
                  </h2>
                  <p>{app.callback}</p>
                </div>
                <button className="button danger" disabled={busy} onClick={() => disconnect(app)}>
                  Disconnect
                </button>
              </div>
              <p>
                Read spending · <code>{app.scope}</code>
              </p>
              {app.scope
                .split(" ")
                .slice(1)
                .map((p) => (
                  <button
                    key={p}
                    className="text-button mr-4"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        !confirm(
                          "Remove this permission and cancel pending drafts? Removing expense access also removes splits.",
                        )
                      )
                        return;
                      setBusy(true);
                      try {
                        await api.post("/connected-apps/" + app.id + "/permissions", {
                          owner: user?.id,
                          scope: app.scope
                            .split(" ")
                            .filter((x) => x !== p && (p !== "expenses:create" || x !== "splits:create"))
                            .join(" "),
                        });
                        apps.refresh();
                      } catch {
                        setError("Couldn’t remove access. Refresh and try again.");
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Remove · {permissions[p]}
                  </button>
                ))}
              <p className="muted">
                Approved {when(app.createdAt)} · Expires {when(app.expiresAt)}
              </p>
              <p>
                {app.lastUsedAt
                  ? "Last used " + when(app.lastUsedAt) + " for " + app.lastTool?.replaceAll("_", " ")
                  : "No queries yet"}
              </p>
            </li>
          ))}
        </ul>
      )}
      {apps.data && <ReportSettings key={JSON.stringify(apps.data)} apps={apps.data} />}
      <section className="panel mt-7 p-5 sm:p-7 space-y-4">
        <h2>Ask your AI chat about spending</h2>
        <p>In a chat that supports remote MCP and OAuth, add a server with this address.</p>
        <div className="flex flex-wrap items-center gap-3">
          <code className="min-w-0 flex-1 basis-64 select-all break-all rounded-md bg-[var(--soft)] p-3">
            {endpoint}
          </code>
          <button
            className="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(endpoint);
                setMessage("Address copied.");
              } catch {
                setMessage("Select and copy the address above.");
              }
            }}
          >
            <Copy size={16} />
            Copy
          </button>
        </div>
        {message && <p role="status">{message}</p>}
        {window.location.hostname === "127.0.0.1" && (
          <p className="muted">This local demo requires a client running on the same computer.</p>
        )}
        <p>
          Sign in here when prompted. Check the callback domain before allowing access. The app can read
          payment details and spending across all accounts. To add draft access, reconnect from a client that
          requests those permissions and select them during consent.
        </p>
        <p>
          Try asking “How much did I spend on dining last month after refunds?” Follow the Activity links to
          check the payments behind the answer.
        </p>
      </section>
    </div>
  );
}

export function Consent() {
  const key = useLocation().hash;
  return <ReviewConsent key={key} />;
}
function ReviewConsent() {
  const [chosen, select] = useState<string[]>(["spending:read"]);
  const { user } = useAuth();
  const owner = user?.id;
  const request = useLocation().hash.slice(1);
  const load = useCallback(
    async () =>
      (
        await api.post<AppInfo & { seconds: number }>("/connected-apps/consent", {
          request,
          owner,
          decision: "preview",
        })
      ).data,
    [request, owner],
  );
  const { data, failed } = useResource(load);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function decide(decision: "allow" | "deny") {
    setBusy(true);
    try {
      const response = await api.post<{ redirect: string }>("/connected-apps/consent", {
        request,
        owner,
        decision,
        allowScopes: chosen.join(" "),
      });
      window.location.replace(response.data.redirect);
    } catch {
      setError(true);
      setBusy(false);
    }
  }

  return (
    <main className="wrap py-12">
      <section className="panel max-w-lg mx-auto p-6 sm:p-9 space-y-5 break-words">
        <Brand />
        {failed || error ? (
          <>
            <Notice>Couldn’t confirm this request. Start again from your chat.</Notice>
            <Link to="/connected-apps" className="text-button">
              Check Connected Apps
            </Link>
          </>
        ) : !data ? (
          <Pending />
        ) : (
          <>
            <h1>Share your spending?</h1>
            <p>
              Signed in as <strong>{user?.email}</strong>
            </p>
            <div className="border-y border-[var(--line)] py-4 space-y-1">
              <p className="muted">App name supplied by the client</p>
              <h2>
                <bdi>{data.name}</bdi>
              </h2>
              <p>
                Returns to <strong className="break-all">{data.callback}</strong>
              </p>
            </div>
            <p>Only continue if you started this request and trust the domain above.</p>
            <p>
              For up to {data.seconds === 3600 ? "one hour" : "30 days"}, this app can search payments and
              read amounts, descriptions, dates, categories, account names and shared bill totals across your
              ledger.
            </p>
            <p>
              Read access includes budget limits, recurring plans, and statement balances. No app can move
              money. Each draft needs your approval here.
            </p>
            {data.scope.includes(" ") && (
              <fieldset className="space-y-3">
                <legend>Optional draft permissions</legend>
                {data.scope
                  .split(" ")
                  .slice(1)
                  .map((p) => (
                    <label key={p} className="flex gap-2 items-center">
                      <input
                        type="checkbox"
                        checked={chosen.includes(p)}
                        disabled={p === "splits:create" && !chosen.includes("expenses:create")}
                        onChange={(e) =>
                          select(
                            e.target.checked
                              ? [...chosen, p]
                              : chosen.filter(
                                  (x) => x !== p && (p !== "expenses:create" || x !== "splits:create"),
                                ),
                          )
                        }
                      />
                      {permissions[p]}
                    </label>
                  ))}
              </fieldset>
            )}
            <p className="muted">
              Disconnect anytime in Connected Apps. The app may keep data it has already read.
            </p>
            <div className="actions justify-end">
              <button className="button" disabled={busy} onClick={() => decide("deny")}>
                Deny
              </button>
              <button className="button primary" disabled={busy} onClick={() => decide("allow")}>
                {chosen.length === 1 ? "Allow read access" : "Allow selected permissions"}
              </button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
