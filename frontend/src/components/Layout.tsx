import { overviewSettings, type OverviewSettings } from "../lib/overview";
import { readPreference, writePreference } from "../lib/quickEntry";
import { LedgerVersion, Privacy, OverviewPreferences } from "../context/ledgerDisplay";
import { PaymentDialog } from "./AddTransaction";
import "./Layout.css";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router-dom";
import {
  ListChecks,
  Search,
  Plus,
  ArrowLeftRight,
  ChartPie,
  LayoutDashboard,
  LogOut,
  Plug,
  Users,
  Wallet,
  Eye,
  EyeOff,
} from "lucide-react";
import { useAuth } from "../context/useAuth";
import ThemeSwitch from "./ThemeSwitch";
import { Brand } from "./UI";
import { cloudflare } from "../lib/api";

const navigation = [
  { path: "/", label: "Overview", icon: LayoutDashboard },
  { path: "/transactions", label: "Activity", icon: ArrowLeftRight },
  { path: "/accounts", label: "Accounts", icon: Wallet },
  { path: "/people", label: "People", icon: Users },
  { path: "/plan", label: "Plan", icon: ChartPie },
];

function Account() {
  const { user, logout } = useAuth();
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const account = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!account.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  return (
    <div
      ref={account}
      className="account"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button ref={trigger} aria-label="Account" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{user?.email.charAt(0).toUpperCase()}</span>
      </button>
      {open && (
        <div className="account-menu">
          <p className="break-all">{user?.email}</p>
          {user?.username && <p>@{user.username}</p>}
          <div className="appearance-row">
            Theme <ThemeSwitch />
          </div>
          <Link to="/setup" className="sign-out" onClick={() => setOpen(false)}>
            <ListChecks size={16} />
            Guided setup
          </Link>
          {cloudflare && (
            <Link to="/connected-apps" className="sign-out" onClick={() => setOpen(false)}>
              <Plug size={16} />
              Connected Apps
            </Link>
          )}
          {signOutFailed && <p role="alert">Sign-out failed. Check your connection and try again.</p>}
          <button
            className="sign-out"
            onClick={() => {
              setSignOutFailed(false);
              void logout().catch(() => setSignOutFailed(true));
            }}
          >
            <LogOut size={16} />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { user } = useAuth();
  const key = "expense-overview:" + user?.id;
  const [savedSettings, setSettings] = useState<{ key: string; value: OverviewSettings }>();
  const settings = savedSettings?.key === key ? savedSettings.value : overviewSettings(readPreference(key));
  function save(value: OverviewSettings) {
    setSettings({ key, value });
    writePreference(key, JSON.stringify(value));
  }
  useEffect(() => {
    document.documentElement.dataset.accent = settings.accent;
    return () => {
      delete document.documentElement.dataset.accent;
    };
  }, [settings.accent]);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [hidden, setHidden] = useState(() => sessionStorage.getItem("hide-amounts") === "yes");
  const [adding, setAdding] = useState(false);
  const [version, refresh] = useState(0);
  const [saved, setSaved] = useState(false);
  const active = ["/goals", "/schedules", "/budgets"].includes(pathname)
    ? "/plan"
    : pathname === "/upload"
      ? "/transactions"
      : pathname.startsWith("/accounts/")
        ? "/accounts"
        : pathname === "/insights"
          ? "/"
          : pathname;
  const upload = useMatch("/upload");
  const apps = useMatch("/connected-apps");
  const check = useMatch("/accounts/check/:id");
  const protectedPage = hidden && Boolean(upload || apps || check);
  function toggle() {
    sessionStorage.setItem("hide-amounts", hidden ? "no" : "yes");
    setHidden(!hidden);
  }
  useEffect(() => {
    if (!saved) return;
    const timeout = setTimeout(() => setSaved(false), 3000);
    return () => clearTimeout(timeout);
  }, [saved]);
  useEffect(() => {
    window.scrollTo(0, 0);
    const title =
      pathname === "/setup"
        ? "Guided setup"
        : active === "/connected-apps"
          ? "Connected Apps"
          : pathname === "/insights"
            ? "Compare spending"
            : navigation.find((item) => item.path === active)?.label;
    document.title = title + " | Expense Tracker";
  }, [pathname, active]);

  return (
    <Privacy.Provider value={hidden}>
      <header className="site-header">
        <div className="wrap header-content">
          <Link to="/">
            <Brand />
          </Link>
          <nav aria-label="Main navigation" className="main-nav">
            {navigation.map(({ path, label, icon: Icon }) => (
              <NavLink key={path} to={path} className={path === active ? "active" : ""} end>
                <Icon size={19} />
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="header-tools">
            <form
              key={pathname}
              className="global-search input-wrap"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                const value = String(new FormData(event.currentTarget).get("search") || "").trim();
                navigate("/transactions" + (value ? "?" + new URLSearchParams({ search: value }) : ""));
              }}
            >
              <Search size={16} />
              <input type="search" name="search" aria-label="Find a payment" placeholder="Find a payment" />
            </form>
            <button
              className="button primary quick-add"
              aria-label="Add transaction"
              onClick={() => setAdding(true)}
            >
              <Plus size={18} />
              <span>Add transaction</span>
            </button>
            <button
              className="icon-button"
              aria-label={hidden ? "Show amounts" : "Hide amounts"}
              onClick={toggle}
            >
              {hidden ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
            <Account />
          </div>
        </div>
      </header>
      <main className={"wrap page" + (hidden ? " private" : "")}>
        {user?.username === null && (
          <div className="panel actions mb-5 p-4">
            <span>Next time, sign in with your email or username and a password.</span>
            <Link className="button" to="/setup-password">
              Set up your password
            </Link>
          </div>
        )}
        {protectedPage && (
          <button className="button" onClick={toggle}>
            Show amounts to continue
          </button>
        )}
        <div hidden={protectedPage} inert={protectedPage}>
          <LedgerVersion.Provider value={version}>
            <OverviewPreferences.Provider value={{ settings, save }}>
              <Outlet />
            </OverviewPreferences.Provider>
          </LedgerVersion.Provider>
        </div>
      </main>
      {adding && (
        <PaymentDialog
          onClose={() => setAdding(false)}
          onAdded={() => {
            refresh((v) => v + 1);
            setSaved(true);
          }}
        />
      )}
      {saved && (
        <div className="saved-toast" role="status">
          Payment saved
        </div>
      )}
    </Privacy.Provider>
  );
}
