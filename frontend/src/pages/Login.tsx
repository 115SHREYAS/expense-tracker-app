import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { useAuth } from "../context/useAuth";
import { errorMessage } from "../lib/api";
import ThemeSwitch from "../components/ThemeSwitch";
import { Brand, Notice } from "../components/UI";
import "./Login.css";

export default function Login() {
  const [registering, setRegistering] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { login, register } = useAuth();

  useEffect(() => {
    document.title = (registering ? "Create account" : "Sign in") + " | Expense Tracker";
  }, [registering]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setLoading(true);
    try {
      const submit = registering ? register : login;
      await submit(String(form.get("email")).trim(), String(form.get("password")));
    } catch (err) {
      setError(errorMessage(err, "Couldn't reach the server. Please try again."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth">
      <header><Brand /><ThemeSwitch /></header>
      <picture className="auth-art">
        <source media="(max-width: 780px)" srcSet="/sunset-wide.webp" />
        <img src="/sunset.webp" alt="" width="1122" height="1402" fetchPriority="high" />
      </picture>
      <section className="auth-content">
        <h1>{registering ? "Create an account" : "Welcome back"}</h1>
        <p>{registering ? "Start tracking your spending and monthly budgets." : "Sign in to your Expense Tracker account."}</p>
        <form onSubmit={handleSubmit}>
          {error && <Notice>{error}</Notice>}
          <label className="field">Email address
            <span className="input-wrap"><Mail size={18} />
              <input name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
            </span>
          </label>
          <div className="field">
            <label htmlFor="password">Password</label>
            <div className="input-wrap">
              <LockKeyhole size={18} />
              <input id="password" type={visible ? "text" : "password"} name="password" required minLength={6}
                autoComplete={registering ? "new-password" : "current-password"}
                placeholder={registering ? "At least 6 characters" : "Enter your password"} />
              <button type="button" className="icon-button" aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </div>
          </div>
          <button className="button primary" disabled={loading}>
            {loading ? (registering ? "Creating account…" : "Signing in…") : registering ? "Create account" : "Sign in"}
          </button>
        </form>
        <p className="auth-switch">
          {registering ? "Already have an account?" : "Don't have an account?"}{" "}
          <button className="text-button" disabled={loading} onClick={() => {
            setRegistering(!registering);
            setVisible(false);
            setError("");
          }}>{registering ? "Sign in" : "Create an account"}</button>
        </p>
      </section>
    </main>
  );
}
