import type { Deliver } from "./email-codes";

const subjects = {
  signup: "Verify your email for Expense Tracker",
  setup: "Set up your Expense Tracker password",
  reset: "Reset your Expense Tracker password",
  notice: "Your Expense Tracker password was changed",
};
export function resend(apiKey: string, from: string): Deliver {
  return async (email, message, id) => {
    if (!apiKey || !from) throw new Error("Missing email configuration");
    const subject = subjects[message.kind];
    const text =
      message.kind === "notice"
        ? "Your Expense Tracker password was reset. All sessions have been signed out. If you didn’t make this change, secure your email account and use Forgot password in Expense Tracker immediately."
        : subject +
          " with this code: " +
          message.code +
          ".\n\nIt expires in 10 minutes and works once. Never share it with anyone. If you didn't request a code, you can ignore this email.";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": message.kind + "-" + id,
      },
      body: JSON.stringify({
        from: "Expense Tracker <" + from + ">",
        to: [email],
        subject,
        text,
      }),
    });
    if (!response.ok) throw new Error("Email service unavailable");
  };
}
