import { useState, useEffect, type ReactNode } from "react";
import api from "../lib/api";
import { AuthContext, type User } from "./useAuth";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState(() => localStorage.getItem("token"));
  const [loading, setLoading] = useState(Boolean(token));

  useEffect(() => {
    if (!token || user) return;
    let active = true;
    api.get("/auth/me")
      .then(res => { if (active) setUser(res.data.user); })
      .catch(() => {
        if (!active) return;
        localStorage.removeItem("token");
        setToken(null);
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, user]);

  async function authenticate(path: string, email: string, password: string) {
    const res = await api.post<{ token: string; user: User }>(path, { email, password });
    localStorage.setItem("token", res.data.token);
    setToken(res.data.token);
    setUser(res.data.user);
  }

  const login = (email: string, password: string) => authenticate("/auth/login", email, password);
  const register = (email: string, password: string) => authenticate("/auth/register", email, password);

  function logout() {
    localStorage.removeItem("token");
    setToken(null);
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, token, login, register, logout, loading }}>
      {children}
    </AuthContext.Provider>
  );
}
