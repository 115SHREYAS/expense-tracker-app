import GuidedSetup from "./pages/GuidedSetup";
import Insights from "./pages/Insights";
import EmailLogin from "./pages/EmailLogin";
import { ConnectedApps, Consent } from "./pages/ConnectedApps";
import { cloudflare } from "./lib/api";
import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { useAuth } from "./context/useAuth";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Transactions from "./pages/Transactions";
import UploadPage from "./pages/UploadPage";
import BalanceCheck from "./pages/BalanceCheck";
import { Accounts, People, Plan } from "./pages/Workspace";
import "./pages/Workspace.css";
import { Pending } from "./components/UI";

const Dashboard = lazy(() => import("./pages/Dashboard"));

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Pending />;
  if (
    !user &&
    cloudflare &&
    (location.pathname === "/connect" ||
      ["/transactions", "/connected-apps", "/insights"].includes(location.pathname))
  )
    return <EmailLogin />;
  return user ? <>{children}</> : <Navigate to="/login" replace />;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Pending />;
  return user ? <Navigate to="/" replace /> : <>{children}</>;
}

function SetupPassword() {
  const { user, loading } = useAuth();
  if (loading) return <Pending />;
  if (!user) return <Navigate to="/login" replace />;
  return user.username === null ? <EmailLogin /> : <Navigate to="/" replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route
            path="/login"
            element={<PublicRoute>{cloudflare ? <EmailLogin /> : <Login />}</PublicRoute>}
          />
          {cloudflare && <Route path="/setup-password" element={<SetupPassword />} />}
          {cloudflare && (
            <Route
              path="/connect"
              element={
                <PrivateRoute>
                  <Consent />
                </PrivateRoute>
              }
            />
          )}
          <Route
            element={
              <PrivateRoute>
                <Layout />
              </PrivateRoute>
            }
          >
            <Route
              path="/"
              element={
                <Suspense fallback={<Pending />}>
                  <Dashboard />
                </Suspense>
              }
            />
            {cloudflare && <Route path="/insights" element={<Insights />} />}
            <Route path="/setup" element={<GuidedSetup />} />
            <Route path="/transactions" element={<Transactions />} />
            {cloudflare && <Route path="/connected-apps" element={<ConnectedApps />} />}
            <Route path="/upload" element={<UploadPage />} />
            <Route path="/accounts/check/:id" element={<BalanceCheck />} />
            <Route path="/accounts" element={<Accounts />} />
            <Route path="/people" element={<People />} />
            <Route path="/plan" element={<Plan />} />
            <Route path="/budgets" element={<Plan />} />
            <Route path="/goals" element={<Plan />} />
            <Route path="/schedules" element={<Plan />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
