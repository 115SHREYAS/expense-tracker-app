import { useState, useEffect, type ReactNode } from "react";
import api, { cloudflare } from "../lib/api";
import { AuthContext, type User } from "./useAuth";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState(() => (cloudflare ? null : localStorage.getItem("token")));
  const [loading, setLoading] = useState(cloudflare || Boolean(token));

  useEffect(() => {
    if ((!cloudflare && !token) || user) return;
    let active = true;
    api
      .get("/auth/me")
      .then((res) => {
        if (active) setUser(res.data.user);
      })
      .catch(() => {
        if (!active) return;
        if (cloudflare) return;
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

  async function authenticate(path: string, email: string, password: string) {
    if (cloudflare) throw new Error("Sign in through Cloudflare Access");
    const res = await api.post<{ token: string; user: User }>(path, { email, password });
    localStorage.setItem("token", res.data.token);
    setToken(res.data.token);
    setUser(res.data.user);
  }

  const login = (email: string, password: string) => authenticate("/auth/login", email, password);
  const register = (email: string, password: string) => authenticate("/auth/register", email, password);

  function logout() {
    if (cloudflare) {
      window.location.replace("/cdn-cgi/access/logout");
      return;
    }
    localStorage.removeItem("token");
    setToken(null);
    setUser(null);
  }

  if (cloudflare && !user && !loading)
    return (
      <main className="panel max-w-md mx-auto mt-16 p-6">
        <h1>Couldn’t open your ledger</h1>
        <p className="muted my-4">
          Sign in with an approved email. If you already did, check that the ledger owner has added that
          address.
        </p>
        <div className="actions">
          <button className="button primary" onClick={() => window.location.reload()}>
            Try again
          </button>
          <button className="button" onClick={logout}>
            Switch account
          </button>
        </div>
      </main>
    );
  return (
    <AuthContext.Provider value={{ user, token, login, register, logout, loading }}>
      {children}
    </AuthContext.Provider>
  );
}
