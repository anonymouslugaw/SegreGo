// Points the SMS gateway's webhooks at our sms-webhook function (ARCHITECTURE.md §13). Safe to run again:
// it first removes the webhooks that already have our URL, and leaves any others alone.
// Run from the repo root: npm --prefix scripts run register-webhooks
export {}; // makes this file a module, which top-level await needs

const EVENTS = ["sms:received", "sms:sent", "sms:delivered", "sms:failed"]; // the gateway takes one event per webhook

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing in .env.local`);
  return value;
}

const url = new URL("/functions/v1/sms-webhook", env("SUPABASE_URL")).href;
const api = `${env("SMSGATE_BASE_URL")}/webhooks`;
const headers = {
  Authorization: `Basic ${btoa(`${env("SMSGATE_USERNAME")}:${env("SMSGATE_PASSWORD")}`)}`,
  "Content-Type": "application/json",
};

/** Calls the gateway, or throws saying which step failed. */
async function call(step: string, target: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(target, { ...init, headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${step}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res;
}

const existing = (await (await call("list webhooks", api)).json()) as { id: string; url: string }[];
for (const hook of existing.filter((h) => h.url === url)) {
  await call("delete old webhook", `${api}/${encodeURIComponent(hook.id)}`, { method: "DELETE" });
}
for (const event of EVENTS) {
  await call(`register ${event}`, api, { method: "POST", body: JSON.stringify({ url, event }) });
  console.log(`Registered ${event}`);
}
