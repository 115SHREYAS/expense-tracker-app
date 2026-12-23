import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, KeyRound, Mail } from "lucide-react";
import { useAuth } from "../context/useAuth";
import api, { errorMessage } from "../lib/api";
import ThemeSwitch from "../components/ThemeSwitch";
import { Brand, Notice } from "../components/UI";
import "./Login.css";

type Challenge = { challengeId: string; expiresIn: number; resendAfter: number };
const demo = window.location.origin === "http://127.0.0.1:8787";

export default function EmailLogin() {
  const { verifyCode } = useAuth();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");
  const [wait, setWait] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    document.title = (challenge ? "Check your email" : "Sign in") + " | Expense Tracker";
    if (!challenge) return;
    codeInput.current?.focus();
    const retryAt = Date.now() + challenge.resendAfter * 1000;
    const timer = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setWait(seconds);
      if (!seconds) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [challenge]);

  async function send() {
    if (busy || wait) return;
    setBusy("send");
    setError("");
    try {
      const { data } = await api.post<Challenge>("/auth/request", { email: email.trim() });
      setChallenge(data);
      setWait(data.resendAfter);
      setPreview("");
      setCode("");
      if (demo) {
        const mail = await api.post<{ code: string }>("/auth/demo-mail", { challengeId: data.challengeId });
        setPreview(mail.data.code);
      }
    } catch (e) {
      setError(errorMessage(e, "Couldn’t send a code. Check your connection and try again."));
    } finally {
      setBusy(null);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!challenge) return send();
    if (busy || code.length !== 6) return;
    setError("");
    setBusy("verify");
    try {
      await verifyCode(email.trim(), challenge.challengeId, code);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t verify that code. Try again."));
      codeInput.current?.select();
    } finally {
      setBusy(null);
    }
  }
  function changeEmail() {
    setChallenge(null);
    setPreview("");
    setCode("");
    setError("");
    setWait(0);
  }
  return (
    <main className="auth">
      <header>
        <Brand />
        <ThemeSwitch />
      </header>
      <picture className="auth-art">
        <source media="(max-width: 780px)" srcSet="/sunset-wide.webp" />
        <img src="/sunset.webp" alt="" width="1122" height="1402" fetchPriority="high" />
      </picture>
      <section className="auth-content">
        <h1>{challenge ? "Check your email" : "Sign in with email"}</h1>
        <p className="break-all" aria-live="polite">
          {challenge ? (
            <>
              Enter the six-digit code sent to <strong>{email.trim()}</strong>. It expires in{" "}
              {challenge.expiresIn / 60} minutes.
            </>
          ) : (
            "We’ll send a one-time code. If you’re new, verifying your email creates a private ledger."
          )}
        </p>
        <form onSubmit={submit}>
          {error && <Notice>{error}</Notice>}
          {demo && (
            <div className="demo-mail" role="status">
              {preview ? (
                <>
                  Local test code <strong>{preview}</strong>
                </>
              ) : (
                "Local demo · Your test code will appear here. No email leaves this device."
              )}
            </div>
          )}
          {challenge ? (
            <label className="field">
              Verification code
              <span className="input-wrap">
                <KeyRound size={18} />
                <input
                  ref={codeInput}
                  key={challenge.challengeId}
                  className="email-code"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="000000"
                  pattern="[0-9]{6}"
                  required
                  value={code}
                  readOnly={!!busy}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                />
              </span>
            </label>
          ) : (
            <label className="field">
              Email address
              <span className="input-wrap">
                <Mail size={18} />
                <input
                  key="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  placeholder="you@example.com"
                  value={email}
                  readOnly={!!busy}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </span>
            </label>
          )}
          <button
            type="submit"
            className="button primary"
            disabled={!!busy || (!!challenge && code.length !== 6)}
          >
            {busy === "verify"
              ? "Verifying…"
              : busy
                ? "Sending…"
                : challenge
                  ? "Verify and sign in"
                  : "Send code"}
            {!busy && <ArrowRight size={17} />}
          </button>
        </form>
        {challenge && (
          <div className="code-options">
            <button type="button" className="text-button" onClick={changeEmail} disabled={!!busy}>
              Change email
            </button>
            <button type="button" className="text-button" onClick={send} disabled={!!busy || wait > 0}>
              {wait ? "Resend in " + wait + "s" : "Resend code"}
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
