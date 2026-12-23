import type { Deliver } from "./email-login";

export function resend(apiKey: string, from: string): Deliver {
  return async (email, code, id) => {
    if (!apiKey || !from) throw new Error("Missing email configuration");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "login-" + id,
      },
      body: JSON.stringify({
        from: "Expense Tracker <" + from + ">",
        to: [email],
        subject: "Your Expense Tracker sign-in code",
        text:
          "Your Expense Tracker sign-in code is " +
          code +
          ".\n\nIt expires in 10 minutes and works once. Never share it with anyone. If you didn't request a code, you can ignore this email.",
      }),
    });
    if (!response.ok) throw new Error("Email service unavailable");
  };
}
