/**
 * agent/dispatch.ts — maps an NL-agent tool call to the backend call (the only place tools touch ns()).
 *
 * Reads run straight away. Writes only run after the user clicks Confirm on the proposal card
 * (see main.ts), and pass the pending action's id as the idempotency key so a retry can't repeat them.
 */
import { ns, type Actor } from "../notslack.js";

type Input = Record<string, any>;

export async function dispatchTool(name: string, actor: Actor, input: Input, idempotencyKey?: string): Promise<any> {
  switch (name) {
    case "overview":
    case "requests":
    case "team":
    case "activity":
    case "transactions":
    case "policies":
      return ns(name, actor);

    case "requestPayment":
      return ns("requestPayment", actor, { to: input.to, amount: input.amount, token: input.token, reason: input.reason, idempotencyKey });
    case "swap":
      return ns("swap", actor, { tokenIn: input.tokenIn, tokenOut: input.tokenOut, amountIn: input.amountIn, reason: input.reason, idempotencyKey });
    case "approve":
      return ns("approve", actor, { requestId: input.requestId });
    case "reject":
      return ns("reject", actor, { requestId: input.requestId, reason: input.reason });
    case "veto":
      return ns("veto", actor, { requestId: input.requestId, reason: input.reason });
    case "pause":
      return ns("pause", actor, { reason: input.reason });

    // owner actions: signed by the backend with the owner's wallet (session signer), never by Slack
    case "releaseTx":
      return ns("ownerAction", actor, { op: "release", requestId: input.requestId });
    case "ownerCancelTx":
      return ns("ownerAction", actor, { op: "cancel", requestId: input.requestId });
    case "unpause":
      return ns("ownerAction", actor, { op: "change", change: { op: "unpause", reason: input.reason } });
    case "addSupplier":
      return ns("ownerAction", actor, { op: "change", change: { op: "setRecipient", address: input.address, ok: true, name: input.name, reason: input.reason } });
    case "removeSupplier": {
      const o = await ns<{ suppliers: { name: string; address: string }[] }>("overview", actor);
      const s = o.suppliers.find((x) => x.name.toLowerCase() === String(input.name).toLowerCase());
      if (!s) throw Object.assign(new Error(`no supplier called "${input.name}"`), { status: 422, code: "UnknownSupplier" });
      return ns("ownerAction", actor, { op: "change", change: { op: "setRecipient", address: s.address, ok: false, name: s.name, reason: input.reason } });
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

/** One plain sentence describing what a write tool will do (shown on the Confirm card). */
export function summarize(tool: string, i: Input): string {
  const why = i.reason ? ` (${i.reason})` : "";
  switch (tool) {
    case "requestPayment": return `Pay *${i.amount} ${i.token}* to *${i.to}*${why}`;
    case "swap": return `Swap *${i.amountIn} ${i.tokenIn}* → *${i.tokenOut}*${why}`;
    case "approve": return `Approve request \`${String(i.requestId).slice(0, 8)}…\``;
    case "reject": return `Reject request \`${String(i.requestId).slice(0, 8)}…\`${why}`;
    case "veto": return `Veto request \`${String(i.requestId).slice(0, 8)}…\`${why}`;
    case "releaseTx": return `Release time-locked request \`${String(i.requestId).slice(0, 8)}…\``;
    case "ownerCancelTx": return `Cancel request \`${String(i.requestId).slice(0, 8)}…\``;
    case "pause": return `⛔ Pause the whole treasury${why}`;
    case "unpause": return `Unpause the treasury${why}`;
    case "addSupplier": return `Add supplier *${i.name}* (\`${i.address}\`) — time-locked${why}`;
    case "removeSupplier": return `Remove supplier *${i.name}* — time-locked${why}`;
    default: return tool;
  }
}
