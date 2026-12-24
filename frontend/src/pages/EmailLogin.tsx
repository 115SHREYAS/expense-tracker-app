import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Eye, EyeOff, KeyRound, LockKeyhole, Mail, UserRound } from "lucide-react";
import { useAuth, type User } from "../context/useAuth";
import api, { errorMessage } from "../lib/api";
import ThemeSwitch from "../components/ThemeSwitch";
import { Brand, Notice } from "../components/UI";
import "./Login.css";

type Intent = "signup" | "setup" | "reset";
type Challenge = { challengeId: string; expiresIn: number; resendAfter: number };
type Screen =
  | { kind: "login"; changed: boolean }
  | { kind: "email"; intent: Intent }
  | { kind: "code"; intent: Intent; challenge: Challenge; preview: string }
  | { kind: "password"; purpose: Intent; challengeId: string };
const demo = window.location.origin === "http://127.0.0.1:8787";
const titles = { signup: "Create account", setup: "Set up your password", reset: "Forgot password?" };
const flow = (intent: Intent) => (intent === "signup" ? "signup" : "recovery");

function PasswordField({
  name,
  label,
  current = false,
  forgot,
}: {
  name: string;
  label: string;
  current?: boolean;
  forgot?: () => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <div className="password-label">
        <label htmlFor={name}>{label}</label>
        {forgot && (
          <button type="button" className="text-button" onClick={forgot}>
            Forgot password?
          </button>
        )}
      </div>
      <span className="input-wrap password-wrap">
        <LockKeyhole size={18} />
        <input
          id={name}
          name={name}
          type={visible ? "text" : "password"}
          required
          autoComplete={current ? "current-password" : "new-password"}
        />
        <button
          type="button"
          className="icon-button"
          onClick={() => setVisible(!visible)}
          aria-label={(visible ? "Hide " : "Show ") + label.toLowerCase()}
          aria-pressed={visible}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </span>
    </div>
  );
}

export default function EmailLogin() {
  const { login, user, updateSession } = useAuth();
  const [screen, setScreen] = useState<Screen>(
    user ? { kind: "email", intent: "setup" } : { kind: "login", changed: false },
  );
  const [email, setEmail] = useState(user?.email ?? "");
  const [identifier, setIdentifier] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [wait, setWait] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const title =
    screen.kind === "login"
      ? "Sign in"
      : screen.kind === "email"
        ? titles[screen.intent]
        : screen.kind === "code"
          ? "Check your email"
          : screen.purpose === "reset"
            ? "Choose a new password"
            : "Choose your login";
  const action =
    screen.kind === "login"
      ? "Sign in"
      : screen.kind === "email"
        ? "Send code"
        : screen.kind === "code"
          ? "Verify code"
          : screen.purpose === "signup"
            ? "Create account"
            : screen.purpose === "setup"
              ? "Save and continue"
              : "Reset password";
  useEffect(() => {
    document.title = title + " | Expense Tracker";
    if (screen.kind === "code") codeInput.current?.focus();
    else if (screen.kind !== "login" || screen.changed) heading.current?.focus();
  }, [screen, title]);
  useEffect(() => {
    if (screen.kind !== "code") return;
    const retryAt = Date.now() + screen.challenge.resendAfter * 1000;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setWait(remaining);
      if (!remaining) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  function begin(intent: Intent) {
    setError("");
    setEmail(user?.email ?? (identifier.includes("@") ? identifier.trim() : ""));
    setScreen({ kind: "email", intent });
  }
  function back() {
    setError("");
    setScreen({ kind: "login", changed: false });
  }
  async function send(intent: Intent) {
    const { data: challenge } = await api.post<Challenge>("/auth/" + flow(intent) + "/request", {
      email: email.trim(),
    });
    let preview = "";
    if (demo) {
      const mail = await api
        .post<{ code: string }>("/auth/demo-mail", { challengeId: challenge.challengeId })
        .catch(() => null);
      preview = mail?.data.code ?? "";
    }
    setWait(challenge.resendAfter);
    setScreen({ kind: "code", intent, challenge, preview });
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "");
    setBusy(true);
    setError("");
    try {
      if (screen.kind === "login") {
        await login(identifier.trim(), value("password"));
      } else if (screen.kind === "email") {
        await send(screen.intent);
      } else if (screen.kind === "code") {
        const { challengeId } = screen.challenge;
        const { data } = await api.post<{ purpose: Intent }>("/auth/" + flow(screen.intent) + "/verify", {
          email: email.trim(),
          challengeId,
          code: value("code"),
        });
        setScreen({ kind: "password", purpose: data.purpose, challengeId });
      } else {
        const password = value("password");
        if (password !== value("confirmation")) {
          setError("Passwords don’t match. Check both fields and try again.");
          return;
        }
        const { purpose, challengeId } = screen;
        const payload = { email: email.trim(), challengeId, password };
        if (purpose === "reset") {
          await api.post("/auth/reset/complete", payload);
          updateSession(null);
          setIdentifier(email.trim());
          setScreen({ kind: "login", changed: true });
        } else {
          const { data } = await api.post<{ user: User }>("/auth/" + purpose + "/complete", {
            ...payload,
            username: value("username").trim(),
          });
          if (!data.user?.id) throw new Error("Missing user");
          updateSession(data.user);
        }
      }
    } catch (e) {
      setError(errorMessage(e, "Couldn’t complete that step. Check your connection and try again."));
      codeInput.current?.select();
    } finally {
      setBusy(false);
    }
  }
  async function resend() {
    if (screen.kind !== "code" || wait || busy) return;
    setBusy(true);
    setError("");
    try {
      await send(screen.intent);
    } catch (e) {
      setError(errorMessage(e, "Couldn’t request a new code. Try again shortly."));
    } finally {
      setBusy(false);
    }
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
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {screen.kind === "login" && screen.changed && (
          <p role="status">Password updated. Sign in with your new password.</p>
        )}
        {screen.kind === "email" && (
          <p>
            {screen.intent === "signup"
              ? "Verify your email, then choose a username and password."
              : screen.intent === "setup"
                ? "Use the email you used for sign-in codes. Your existing ledger will stay with you."
                : "Enter the email linked to your ledger to receive a reset code."}
          </p>
        )}
        {screen.kind === "code" && (
          <p className="break-all" aria-live="polite">
            If <strong>{email.trim()}</strong> is eligible, you’ll receive a six-digit code. It expires in{" "}
            {screen.challenge.expiresIn / 60} minutes. We send at most one code per minute.
          </p>
        )}
        {screen.kind === "password" && (
          <p className="break-all">
            Email verified for <strong>{email.trim()}</strong>.
            {screen.purpose === "reset"
              ? " Resetting signs you out on every device."
              : " You can sign in with your email or username."}
          </p>
        )}
        <form key={screen.kind} onSubmit={submit} aria-busy={busy}>
          {error && <Notice>{error}</Notice>}
          <fieldset className="auth-fields" disabled={busy}>
            {screen.kind === "login" && (
              <>
                <label className="field">
                  Email or username
                  <span className="input-wrap">
                    <UserRound size={18} />
                    <input
                      name="identifier"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      maxLength={254}
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                    />
                  </span>
                </label>
                <PasswordField name="password" label="Password" current forgot={() => begin("reset")} />
              </>
            )}
            {screen.kind === "email" && (
              <label className="field">
                Email address
                <span className="input-wrap">
                  <Mail size={18} />
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    required
                    maxLength={254}
                    value={email}
                    readOnly={!!user}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </span>
              </label>
            )}
            {screen.kind === "code" && (
              <>
                {demo && (
                  <div className="demo-mail" role="status">
                    {screen.preview ? (
                      <>
                        Local test code <strong>{screen.preview}</strong>
                      </>
                    ) : (
                      "No test code available. Check the account type or try again later."
                    )}
                  </div>
                )}
                <label className="field">
                  Verification code
                  <span className="input-wrap">
                    <KeyRound size={18} />
                    <input
                      key={screen.challenge.challengeId}
                      ref={codeInput}
                      name="code"
                      className="email-code"
                      required
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      placeholder="000000"
                      onInput={(e) => {
                        e.currentTarget.value = e.currentTarget.value.replace(/\D/g, "").slice(0, 6);
                      }}
                    />
                  </span>
                </label>
              </>
            )}
            {screen.kind === "password" && (
              <>
                {screen.purpose !== "reset" ? (
                  <label className="field">
                    Username
                    <span className="input-wrap">
                      <UserRound size={18} />
                      <input
                        name="username"
                        required
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        minLength={3}
                        maxLength={24}
                        pattern="[a-zA-Z0-9_]{3,24}"
                        title="Use 3–24 letters, numbers or underscores."
                      />
                    </span>
                    <small>3–24 letters, numbers or underscores</small>
                  </label>
                ) : (
                  <input type="hidden" name="username" autoComplete="username" value={email.trim()} />
                )}
                <div className="field">
                  <PasswordField name="password" label="New password" />
                  <small>Use 15–128 characters. Try a unique passphrase.</small>
                </div>
                <PasswordField name="confirmation" label="Confirm password" />
              </>
            )}
            <button type="submit" className="button primary">
              {busy ? "Please wait…" : action}
              {!busy && <ArrowRight size={17} />}
            </button>
          </fieldset>
        </form>
        {screen.kind === "login" ? (
          <>
            <p className="auth-switch">
              New here?{" "}
              <button type="button" className="text-button" onClick={() => begin("signup")} disabled={busy}>
                Create account
              </button>
            </p>
            <p className="auth-switch setup-link">
              Used email codes before?{" "}
              <button type="button" className="text-button" onClick={() => begin("setup")} disabled={busy}>
                Set up your password
              </button>
            </p>
          </>
        ) : (
          <>
            {screen.kind === "code" && (
              <div className="code-options">
                {!user && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      setError("");
                      setScreen({ kind: "email", intent: screen.intent });
                    }}
                  >
                    Change email
                  </button>
                )}
                <button type="button" className="text-button" disabled={busy || wait > 0} onClick={resend}>
                  {wait ? "Resend in " + wait + "s" : "Resend code"}
                </button>
              </div>
            )}
            {screen.kind === "code" && screen.intent === "signup" && (
              <p>Already have a ledger? Sign in or use password setup.</p>
            )}
            <div className="auth-switch">
              {user ? (
                <Link className="text-button" to="/">
                  Back to ledger
                </Link>
              ) : (
                <button type="button" className="text-button" onClick={back} disabled={busy}>
                  Back to sign in
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
