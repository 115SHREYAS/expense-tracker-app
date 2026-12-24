import axios from "axios";
import { useState, useEffect, useRef, type ReactNode } from "react";
import api, { cloudflare, errorMessage } from "../lib/api";
import { AuthContext, type User } from "./useAuth";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState(() => (cloudflare ? null : localStorage.getItem("token")));
  const [loading, setLoading] = useState(cloudflare || Boolean(token));
  const [sessionError, setSessionError] = useState("");

  useEffect(() => {
    if ((!cloudflare && !token) || user) return;
    let active = true;
    const session = api.get("/auth/me");
    session
      .then((res) => {
        if (!res.data?.user?.id) throw new Error("Sign in required");
        if (active) setUser(res.data.user);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (cloudflare) {
          if (!axios.isAxiosError(err) || err.response?.status !== 401)
            setSessionError(errorMessage(err, "Could not reach your ledger. Check your connection."));
          return;
        }
        localStorage.removeItem("token");
        setToken(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, user]);

  async function authenticateLocal(path: string, email: string, password: string) {
    if (cloudflare) throw new Error("Verify your email to create an account.");
    const res = await api.post<{ token: string; user: User }>(path, { email, password });
    localStorage.setItem("token", res.data.token);
    setToken(res.data.token);
    setUser(res.data.user);
  }

  async function login(identifier: string, password: string) {
    if (!cloudflare) return authenticateLocal("/auth/login", identifier, password);
    const { data } = await api.post<{ user: User }>("/auth/login", { identifier, password });
    if (!data.user?.id) throw new Error("Could not sign in");
    updateSession(data.user);
  }
  const register = (email: string, password: string) => authenticateLocal("/auth/register", email, password);

  const tabs = useRef<BroadcastChannel | null>(null);
  // The cookie is shared by same-origin tabs. Clear any previous user's view
  // when sign-in or sign-out completes in another tab.
  useEffect(() => {
    if (!cloudflare || !("BroadcastChannel" in window)) return;
    const channel = new BroadcastChannel("expense-session");
    tabs.current = channel;
    channel.onmessage = () => window.location.reload();
    return () => {
      tabs.current = null;
      channel.close();
    };
  }, []);
  function updateSession(user: User | null) {
    setSessionError("");
    setUser(user);
    tabs.current?.postMessage("changed");
  }
  async function logout() {
    if (cloudflare) {
      await api.post("/auth/logout", {});
      tabs.current?.postMessage("changed");
    } else localStorage.removeItem("token");
    setToken(null);
    setUser(null);
  }
  if (cloudflare && sessionError && !user && !loading)
    return (
      <main className="panel max-w-md mx-auto mt-16 p-6">
        <h1>Couldn’t open your ledger</h1>
        <p className="muted my-4" role="alert">
          {sessionError}
        </p>
        <div className="actions">
          <button className="button primary" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      </main>
    );
  return (
    <AuthContext.Provider value={{ user, token, login, register, updateSession, logout, loading }}>
      {children}
    </AuthContext.Provider>
  );
}
