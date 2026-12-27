import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { ArrowLeftRight, ChartPie, LayoutDashboard, LogOut, Plug, Users, Wallet, Eye, EyeOff } from "lucide-react";
import { useAuth } from "../context/useAuth";
import ThemeSwitch from "./ThemeSwitch";
import { Brand } from "./UI";
import { cloudflare } from "../lib/api";

const navigation = [
  { path: "/", label: "Overview", icon: LayoutDashboard },
  { path: "/transactions", label: "Activity", icon: ArrowLeftRight },
  { path: "/accounts", label: "Accounts", icon: Wallet },
  { path: "/people", label: "People", icon: Users },
  { path: "/budgets", label: "Plan", icon: ChartPie },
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
    <div ref={account} className="account" onKeyDown={event => {
      if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); }
    }}>
      <button ref={trigger} aria-label="Account" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{user?.email.charAt(0).toUpperCase()}</span>
      </button>
      {open && (
        <div className="account-menu">
          <p className="break-all">{user?.email}</p>
          {user?.username && <p>@{user.username}</p>}
          <div className="appearance-row">Theme <ThemeSwitch /></div>
          {cloudflare && <Link to="/connected-apps" className="sign-out" onClick={() => setOpen(false)}><Plug size={16} />Connected Apps</Link>}
          {signOutFailed && <p role="alert">Sign-out failed. Check your connection and try again.</p>}
          <button className="sign-out" onClick={() => {setSignOutFailed(false); void logout().catch(() => setSignOutFailed(true));}}><LogOut size={16} />Sign out</button>
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [hidden,setHidden]=useState(false);
  const active=pathname==="/goals"||pathname==="/schedules"?"/budgets":pathname==="/upload"?"/transactions":pathname.startsWith("/accounts/")?"/accounts":pathname;
  useEffect(() => {
    window.scrollTo(0, 0);
    const title = active === "/connected-apps" ? "Connected Apps" : navigation.find(item => item.path === active)?.label;
    document.title = title + " | Expense Tracker";
  }, [pathname,active]);

  return (
    <>
      <header className="site-header">
        <div className="wrap header-content">
          <Link to="/"><Brand /></Link>
          <nav aria-label="Main navigation" className="main-nav">
            {navigation.map(({ path, label, icon: Icon }) => (
              <NavLink key={path} to={path} className={path===active?"active":""} end><Icon size={17} />{label}</NavLink>
            ))}
          </nav>
          <div className="actions justify-self-end"><button className="icon-button" aria-label={hidden?"Show amounts":"Hide amounts"} onClick={()=>setHidden(!hidden)}>{hidden?<EyeOff size={17}/>:<Eye size={17}/>}</button><Account /></div>
        </div>
      </header>
      <main className={"wrap page"+(hidden?" private":"")}>
        {user?.username === null && (
          <div className="panel actions mb-5 p-4">
            <span>Next time, sign in with your email or username and a password.</span>
            <Link className="text-button" to="/setup-password">Set up your password</Link>
          </div>
        )}
        <Outlet />
      </main>
    </>
  );
}
