/**
 * agents/riskAgent.ts — the portal's "Risk Agent", watching in Slack.
 *
 * On every feed poll it looks at requests waiting for a decision and flags the ones worth a second look, in
 * #ns-alerts under its own name, tagging the owner and guardians. The rules are plain and deterministic (no LLM
 * deciding whether to stop money):
 *
 *   supplier list change (setRecipient)  → check the address with the supplier before the window ends
 *   large payment (payLarge)             → medium; high at or above RISK_HIGH_AMOUNT (default 10000)
 *   unpause                              → someone is switching payments back on
 *   many requests from one requester     → a burst (5+ in 10 minutes)
 *
 * It only flags by default. With RISK_AUTO_VETO=1 and RISK_AGENT_KEY set, a HIGH-risk time-locked request is also
 * vetoed with the agent's own key (the owner can still re-submit). It never pauses the treasury by itself.
 */
import { agentCall } from "../notslack.js";
import { markSeen } from "../store.js";
import { getChannel } from "../store.js";
import { idsWithRoles } from "../notify.js";
import { recordRun } from "./registry.js";
import type { RequestView } from "../cards/fromRequest.js";

export type Level = "low" | "medium" | "high";
export type Risk = { level: Level; reasons: string[] };
type Req = RequestView & { createdAt: string };

const amountOf = (v: RequestView) => Number(String(v.amount ?? "").replace(/[^0-9.]/g, "")) || 0;
const HIGH_AMOUNT = () => Number(process.env.RISK_HIGH_AMOUNT) || 10_000;

/** Pure: how risky is this request on its own? `burst` = how many requests its requester made in 10 minutes. */
export function assess(v: RequestView, burst = 0): Risk {
  const reasons: string[] = [];
  let level: Level = "low";
  const up = (l: Level) => { if (l === "high" || (l === "medium" && level === "low")) level = l; };

  if (v.fn === "setRecipient") { reasons.push("The supplier list is changing. Check the address with the supplier through another channel."); up("medium"); }
  if (v.fn === "payLarge") {
    reasons.push(`Large payment of ${v.amount ?? "?"}${v.supplier ? ` to ${v.supplier}` : ""}.`);
    up(amountOf(v) >= HIGH_AMOUNT() ? "high" : "medium");
  }
  if (v.fn === "unpause") { reasons.push("Someone is switching payments back on after a pause."); up("medium"); }
  if (burst >= 5) { reasons.push(`${burst} requests from ${v.requester ?? "one requester"} within 10 minutes.`); up("medium"); }
  return { level, reasons };
}

const RECENT_MS = 6 * 3600_000;

export async function riskSweep(client: any, teamId: string, requests: Req[]): Promise<void> {
  const alerts = getChannel(teamId, "ns-alerts");
  if (!alerts) return;
  const now = Date.now();
  const burstOf = (r: Req) => requests.filter((x) => x.requester && x.requester === r.requester && Math.abs(new Date(x.createdAt).getTime() - new Date(r.createdAt).getTime()) < 10 * 60_000).length;

  for (const r of requests) {
    if (r.status !== "PENDING" || now - new Date(r.createdAt).getTime() > RECENT_MS) continue;
    const risk = assess(r, burstOf(r));
    if (risk.level === "low") continue;
    if (markSeen(teamId, "risk", r.id)) continue;

    const tags = (await idsWithRoles(teamId, "OWNER", "GUARDIAN").catch(() => [] as string[])).map((u) => `<@${u}>`).join(" ");
    let vetoed = "";
    const key = process.env.RISK_AGENT_KEY;
    if (risk.level === "high" && process.env.RISK_AUTO_VETO === "1" && key && r.releaseAt) {
      try {
        await agentCall(key, "veto", { requestId: r.id, reason: risk.reasons.join(" ").slice(0, 300) });
        vetoed = "\n🚫 I vetoed it. The owner can submit it again if it is legitimate.";
      } catch (e: any) {
        vetoed = `\n(I tried to veto it but the vault refused: ${e?.message ?? "error"}.)`;
      }
    }
    recordRun(teamId, "risk", `${risk.level} risk: ${r.fn} ${r.id.slice(0, 8)}…${vetoed ? ", vetoed" : ""}`);
    try {
      await client.chat.postMessage({
        channel: alerts,
        username: "Risk Agent",
        icon_emoji: ":shield:",
        text: `${risk.level === "high" ? "🚨" : "⚠️"} *${risk.level.toUpperCase()} risk* · ${r.fn} \`${r.id.slice(0, 8)}…\` ${r.amount ?? ""}${r.supplier ? ` → ${r.supplier}` : ""}\n${risk.reasons.map((x) => `• ${x}`).join("\n")}${vetoed}\n${tags}`.trim(),
        unfurl_links: false,
      });
    } catch (e: any) {
      console.warn("risk alert failed:", e?.data?.error ?? e?.message ?? e);
    }
  }
}
