/**
 * cards/approval.ts — Block Kit blocks for the #ns-approvals card.
 *
 * Pure function: request data in → blocks out. No Slack API calls here.
 * The card is posted once and edited in place as the request's status changes.
 *
 * Statuses are the backend's own (request.status): NEW → REQUESTED → PENDING → APPROVING → COMPLETED,
 * or FAILED / CANCELLED / EXPIRED / ERROR. Button values carry the requestId; the backend decides who may act.
 */

import { richText, line, bullets, txt, emoji, link } from "../ui/rich.js";

export type RequestStatus =
  | "NEW"
  | "REQUESTED"
  | "PENDING"
  | "APPROVING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "EXPIRED"
  | "ERROR";

export type ApprovalCardInput = {
  requestId: string;
  fn: string;           // "pay" | "payLarge" | "agentPay" | "swap" | "setRecipient" | …
  status: RequestStatus | string;
  amount: string;       // "500 USDC" or "500 USDC → OpenUSD"
  supplier?: string;    // supplier name, for pay requests
  requester?: string;   // who asked (a member or an agent)
  reason?: string;
  next: string;         // plain-language next step
  releaseAt?: string;   // ISO — present on time-locked requests
  txHash?: string;      // present once the chain has it
  error?: string;       // present on FAILED / ERROR
};

const STATUS_EMOJI: Record<string, string> = {
  NEW: "hourglass_flowing_sand",
  REQUESTED: "hourglass_flowing_sand",
  PENDING: "raised_hand",
  APPROVING: "arrows_counterclockwise",
  COMPLETED: "white_check_mark",
  FAILED: "x",
  CANCELLED: "no_entry_sign",
  EXPIRED: "alarm_clock",
  ERROR: "warning",
};

const STATUS_LABEL: Record<string, string> = {
  NEW: "Submitting",
  REQUESTED: "Sent to chain",
  PENDING: "Awaiting approval",
  APPROVING: "Approved · executing",
  COMPLETED: "Completed",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
  ERROR: "Error",
};

export const TERMINAL = new Set(["COMPLETED", "FAILED", "CANCELLED", "EXPIRED", "ERROR"]);

/** The line under the header, from the status (the backend's own `next` only exists right after a request is made). */
export function nextText(status: string, o: { releaseAt?: string; txId?: string; error?: string } = {}): string {
  switch (status) {
    case "NEW":
    case "REQUESTED": return "Sending to the chain…";
    case "PENDING":
      return o.releaseAt ? `Time-locked: the team can veto until ${new Date(o.releaseAt).toLocaleString()}, then the owner releases it.` : "Waiting for an approver.";
    case "APPROVING": return "Approved: executing on-chain.";
    case "COMPLETED": return `Done${o.txId ? ` · tx ${o.txId}` : ""}.`;
    case "FAILED": return `Failed${o.error ? `: ${o.error}` : ""}.`;
    case "CANCELLED": return "Cancelled.";
    case "EXPIRED": return "Expired before it was approved.";
    default: return o.error ?? status;
  }
}

function fnLabel(fn: string): string {
  const map: Record<string, string> = {
    pay: "Payment",
    payLarge: "Large payment",
    agentPay: "Agent payment",
    agentAutoPay: "Agent auto-pay",
    swap: "Swap",
    agentSwap: "Agent swap",
    setRecipient: "Supplier change",
    setTokenPolicy: "Limit change",
    setAutoPay: "Auto-pay change",
    setSwapParams: "Swap settings change",
    setPool: "Pool change",
    setTimeLock: "Time-lock change",
    pause: "Treasury pause",
    unpause: "Treasury unpause",
  };
  return map[fn] ?? fn;
}

/** Payments and swaps that a human approver decides on while they are PENDING. */
const APPROVABLE = new Set(["pay", "agentPay", "agentAutoPay", "swap", "agentSwap"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildApprovalCard(r: ApprovalCardInput): any[] {
  const status = r.status in STATUS_LABEL ? r.status : "PENDING";
  const isDone = TERMINAL.has(status);
  const isPending = status === "PENDING";
  const isTimeLocked = !!r.releaseAt;

  const headerText = `${fnLabel(r.fn)} · ${STATUS_LABEL[status]}`;

  const metaItems: object[][] = [[emoji("label"), txt("  " + r.requestId.slice(0, 8) + "…", { code: true })]];
  if (r.supplier) metaItems.push([emoji("office"), txt("  " + r.supplier)]);
  if (r.amount) metaItems.push([emoji("moneybag"), txt("  " + r.amount, { bold: true })]);
  if (r.requester) metaItems.push([emoji("bust_in_silhouette"), txt("  requested by " + r.requester)]);
  if (r.reason) metaItems.push([emoji("speech_balloon"), txt("  " + r.reason, { italic: true })]);

  const blocks: object[] = [
    { type: "header", text: { type: "plain_text", text: `${headerText}`.slice(0, 150), emoji: true } },
    richText([bullets(metaItems)]),
  ];

  if (isTimeLocked && !isDone) {
    blocks.push({
      type: "context",
      elements: [{ type: "mrkdwn", text: `⏳ *Time-locked*: earliest release ${new Date(r.releaseAt!).toLocaleString()}` }],
    });
  }

  blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `:${STATUS_EMOJI[status]}: ${r.next}` }] });

  if (r.txHash) {
    blocks.push(
      richText([line([emoji("link"), txt("  "), link(`https://sepolia.basescan.org/tx/${r.txHash}`, "View on Basescan")])]),
    );
  }

  if (r.error && status !== "COMPLETED") {
    blocks.push(richText([line([emoji("x"), txt("  Error: ", { bold: true }), txt(r.error.slice(0, 500), { italic: true })])]));
  }

  // Action buttons only while the request waits for a decision. The backend refuses anyone without the role.
  if (isPending) {
    const buttons: object[] = [];

    if (!isTimeLocked && APPROVABLE.has(r.fn)) {
      buttons.push({
        type: "button",
        text: { type: "plain_text", text: "✅ Approve", emoji: true },
        style: "primary",
        action_id: "ns_approve",
        value: r.requestId,
        confirm: {
          title: { type: "plain_text", text: "Confirm approval" },
          text: { type: "mrkdwn", text: `Approve *${r.amount}*${r.supplier ? ` for ${r.supplier}` : ""}?` },
          confirm: { type: "plain_text", text: "Approve" },
          deny: { type: "plain_text", text: "Cancel" },
        },
      });
      buttons.push({ type: "button", text: { type: "plain_text", text: "❌ Reject", emoji: true }, style: "danger", action_id: "ns_reject", value: r.requestId });
    }

    if (isTimeLocked) {
      // payLarge and every owner change: the team can veto in the window; the owner releases or cancels after it
      buttons.push({ type: "button", text: { type: "plain_text", text: "🚫 Veto", emoji: true }, action_id: "ns_veto", value: r.requestId });
      buttons.push({
        type: "button",
        text: { type: "plain_text", text: "🔓 Release", emoji: true },
        style: "primary",
        action_id: "ns_release",
        value: r.requestId,
        confirm: {
          title: { type: "plain_text", text: "Release now?" },
          text: { type: "mrkdwn", text: "Only the owner can release, and only after the veto window." },
          confirm: { type: "plain_text", text: "Release" },
          deny: { type: "plain_text", text: "Not yet" },
        },
      });
      buttons.push({ type: "button", text: { type: "plain_text", text: "🗑 Cancel", emoji: true }, style: "danger", action_id: "ns_owner_cancel", value: r.requestId });
    }

    if (buttons.length > 0) blocks.push({ type: "actions", elements: buttons });
  }

  return blocks;
}
