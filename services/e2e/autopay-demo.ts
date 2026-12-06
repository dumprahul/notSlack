/**
 * autopay-demo.ts — send ONE agent auto-payment to a running dev stack, the way an AI agent would.
 *
 *   AGENT_API_KEY=nsk_… npm run demo:autopay -w @notslack/e2e -- "Acme Corp" USDC 5 [INVOICE]
 *
 * It needs: the dev stack running (npm run dev:stack -w @notslack/e2e), auto-pay switched on for the business,
 * the supplier marked auto-pay eligible with a monthly cap, and an agent with the auto-pay permission.
 * The key is read from the environment only; it is never printed. Pass nothing secret on the command line.
 *
 * What it shows: the caps first (overview), then the payment, then the same invoice again to prove a retry
 * does not pay twice. Refusals are printed in the vault's own words.
 */
const url = (process.env.ORCHESTRATOR_URL ?? "http://127.0.0.1:7400").replace(/\/$/, "");
const key = process.env.AGENT_API_KEY;
const [to, token = "USDC", amount = "1", invoice = `DEMO-${Date.now()}`] = process.argv.slice(2);

if (!key) {
  console.error("Set AGENT_API_KEY (the agent's key from the portal's Team page).");
  process.exit(1);
}
if (!to) {
  console.error('Usage: npm run demo:autopay -w @notslack/e2e -- "<supplier name>" [USDC|OpenUSD|ETH] [amount] [invoice]');
  process.exit(1);
}

async function call(action: string, body: Record<string, unknown> = {}) {
  const r = await fetch(`${url}/v1/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => {
    console.error(`Cannot reach the orchestrator at ${url}. Start it with: npm run dev:stack -w @notslack/e2e (or set ORCHESTRATOR_URL).`);
    process.exit(1);
  });
  const text = await r.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
  return { status: r.status, body: json };
}

const show = (label: string, r: { status: number; body: any }) => {
  const b = r.body;
  if (r.status === 200 || r.status === 202) console.log(`✅ ${label}: ${b.view ? `${b.view.fn} ${b.view.amount ?? ""} → ${b.view.supplier ?? ""} · ${b.view.status}` : JSON.stringify(b).slice(0, 200)}${b.next ? `\n   next: ${b.next}` : ""}`);
  else console.log(`⛔ ${label} refused (${r.status}): ${b.reason ?? b.error ?? JSON.stringify(b).slice(0, 200)}${b.code ? `  [${b.code}]` : ""}`);
};

const ov = await call("overview");
if (ov.status !== 200) {
  show("overview", ov);
  process.exit(1);
}
const o = ov.body;
const row = o.tokens?.find((t: any) => String(t.token).toLowerCase() === token.toLowerCase());
const sup = o.suppliers?.find((s: any) => String(s.name).toLowerCase() === to.toLowerCase());
console.log(`Business ${o.business} · paused: ${o.paused} · auto-pay switch: ${o.autoPayEnabled ? "ON" : "OFF"}`);
console.log(`${token}: balance ${row?.balance ?? "?"} · auto-pay cap per payment ${row?.caps?.autoPay ?? "?"} · left today ${row?.leftToday?.autoPay ?? "?"}`);
console.log(`Supplier ${to}: ${sup ? (sup.autoPay ? `auto-pay eligible · month left ${JSON.stringify(sup.monthLeft ?? {})}` : "NOT auto-pay eligible") : "not registered"}\n`);

console.log(`Paying ${amount} ${token} to ${to}, invoice ${invoice}…`);
const first = await call("autoPay", { to, token, amount, invoice });
show("auto-pay", first);

if (first.status === 200 || first.status === 202) {
  const again = await call("autoPay", { to, token, amount, invoice });
  console.log("\nSame invoice again (a retry must not pay twice):");
  show("retry", again);
  const sameId = first.body?.view?.id && first.body?.view?.id === again.body?.view?.id;
  console.log(sameId ? "✅ same request id returned: no double payment" : "ℹ️ check the request ids above");
  console.log("\nWatch it settle in #ns-agents and #ns-transactions (the Slack feed polls every 20s).");
}
