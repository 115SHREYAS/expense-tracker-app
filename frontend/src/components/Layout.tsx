import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { ArrowLeftRight, ChartPie, ChevronDown, LayoutDashboard, LogOut, Upload } from "lucide-react";
import { useAuth } from "../context/useAuth";
import ThemeSwitch from "./ThemeSwitch";
import { Brand } from "./UI";

const navigation = [
  { path: "/", label: "Dashboard", icon: LayoutDashboard },
  { path: "/transactions", label: "Transactions", icon: ArrowLeftRight },
  { path: "/budgets", label: "Budgets", icon: ChartPie },
  { path: "/upload", label: "Import", icon: Upload },
];

function Account() {
  const { user, logout } = useAuth();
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
        <span>{user?.email.charAt(0).toUpperCase()}</span><ChevronDown size={15} />
      </button>
      {open && (
        <div className="account-menu">
          <p className="break-all">{user?.email}</p>
          <button onClick={logout}><LogOut size={16} />Sign out</button>
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    document.title = navigation.find(item => item.path === pathname)?.label + " | Expense Tracker";
  }, [pathname]);

  return (
    <>
      <header className="site-header">
        <div className="wrap header-content">
          <Link to="/"><Brand /></Link>
          <nav aria-label="Main navigation" className="main-nav">
            {navigation.map(({ path, label, icon: Icon }) => (
              <NavLink key={path} to={path} end><Icon size={17} />{label}</NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-3 sm:gap-5">
            <ThemeSwitch />
            <Account />
          </div>
        </div>
      </header>
      <main className="wrap page"><Outlet /></main>
    </>
  );
}
