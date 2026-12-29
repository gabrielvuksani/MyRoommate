import { config } from "./config";

/** Sends plain text through Resend. Logs a failure without the address or the text, which may hold a private link. */
export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  if (!config.email) return;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.email.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: config.email.from, to, subject, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`Could not send an email: Resend answered ${res.status}`);
  } catch (error) {
    console.error("Could not send an email:", (error as Error).name);
  }
}
