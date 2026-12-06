/**
 * cards/approval.ts — Block Kit blocks for the #ns-approvals card.
 *
 * Pure function: request data in → blocks out. No Slack API calls here.
 * The card is posted once and edited in-place as status changes via BullMQ events.
 *
 * Button values always carry the requestId so action handlers know what to act on.
 * Idempotency keys are passed separately by the caller (Slack trigger_id or msg ts).
 */

import { richText, line, bullets, txt, emoji, link } from "../ui/rich.js";

export type RequestStatus =
  | "PENDING"
  | "APPROVED"
  | "EXECUTING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "VETOED";

export type ApprovalCardInput = {
  requestId: string;
  fn: string;           // "pay" | "payLarge" | "swap" | "setRecipient" | etc.
  status: RequestStatus;
  amount: string;       // "500 USDC"
  supplier?: string;    // supplier name, for pay requests
  reason?: string;
  next: string;         // plain-language next step from orchestrator
  releaseAt?: string;   // ISO string — present on time-locked requests
  txHash?: string;      // present once COMPLETED
  error?: string;       // present on FAILED
};

const STATUS_EMOJI: Record<RequestStatus, string> = {
  PENDING:   "hourglass_flowing_sand",
  APPROVED:  "white_check_mark",
  EXECUTING: "arrows_counterclockwise",
  COMPLETED: "white_check_mark",
  FAILED:    "x",
  CANCELLED: "no_entry_sign",
  VETOED:    "no_entry_sign",
};

const STATUS_LABEL: Record<RequestStatus, string> = {
  PENDING:   "Pending approval",
  APPROVED:  "Approved — executing",
  EXECUTING: "Executing on-chain",
  COMPLETED: "Completed",
  FAILED:    "Failed",
  CANCELLED: "Cancelled",
  VETOED:    "Vetoed",
};

function fnLabel(fn: string): string {
  const map: Record<string, string> = {
    pay: "Payment request",
    payLarge: "Large payment request",
    agentPay: "Agent payment",
    agentAutoPay: "Agent auto-pay",
    swap: "Swap request",
    agentSwap: "Agent swap",
    setRecipient: "Add supplier",
    setTokenPolicy: "Token policy change",
    setAutoPay: "Auto-pay config change",
    setSwapParams: "Swap params change",
    pause: "Treasury pause",
    unpause: "Treasury unpause",
  };
  return map[fn] ?? fn;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildApprovalCard(r: ApprovalCardInput): any[] {
  const isDone = ["COMPLETED", "FAILED", "CANCELLED", "VETOED"].includes(r.status);
  const isPending = r.status === "PENDING";
  const isTimeLocked = !!r.releaseAt;

  const headerText = `${fnLabel(r.fn)} · ${STATUS_LABEL[r.status]}`;

  const metaItems: object[][] = [
    [emoji("label"), txt("  " + r.requestId.slice(0, 8) + "…", { code: true })],
  ];
  if (r.supplier) metaItems.push([emoji("office"), txt("  " + r.supplier)]);
  if (r.amount)   metaItems.push([emoji("moneybag"), txt("  " + r.amount, { bold: true })]);
  if (r.reason)   metaItems.push([emoji("speech_balloon"), txt("  " + r.reason, { italic: true })]);

  const blocks: object[] = [
    {
      type: "header",
      text: { type: "plain_text", text: headerText, emoji: true },
    },
    richText([bullets(metaItems)]),
  ];

  // Time-lock countdown banner
  if (isTimeLocked && !isDone) {
    const releaseDate = new Date(r.releaseAt!).toLocaleString();
    blocks.push({
      type: "context",
      elements: [
        { type: "mrkdwn", text: `⏳ *Time-locked* — earliest release: ${releaseDate}` },
      ],
    });
  }

  // "next step" context line
  blocks.push({
    type: "context",
    elements: [{ type: "mrkdwn", text: r.next }],
  });

  // Basescan link on completion
  if (r.txHash) {
    blocks.push(
      richText([
        line([
          emoji("link"),
          txt("  "),
          link(`https://sepolia.basescan.org/tx/${r.txHash}`, "View on Basescan"),
        ]),
      ])
    );
  }

  // Error detail on failure
  if (r.error) {
    blocks.push(
      richText([
        line([emoji("x"), txt("  Error: ", { bold: true }), txt(r.error, { italic: true })]),
      ])
    );
  }

  // Action buttons — only shown while pending/approved
  if (isPending) {
    const isPayOrSwap = ["pay", "payLarge", "agentPay", "agentAutoPay", "swap", "agentSwap"].includes(r.fn);
    const isOwnerChange = !isPayOrSwap;

    const buttons: object[] = [];

    if (isPayOrSwap) {
      buttons.push({
        type: "button",
        text: { type: "plain_text", text: "✅ Approve", emoji: true },
        style: "primary",
        action_id: "ns_approve",
        value: r.requestId,
        confirm: {
          title: { type: "plain_text", text: "Confirm approval" },
          text: { type: "mrkdwn", text: `Approve *${r.amount}* for ${r.supplier ?? r.fn}?` },
          confirm: { type: "plain_text", text: "Approve" },
          deny: { type: "plain_text", text: "Cancel" },
        },
      });
      buttons.push({
        type: "button",
        text: { type: "plain_text", text: "❌ Reject", emoji: true },
        style: "danger",
        action_id: "ns_reject",
        value: r.requestId,
      });
      buttons.push({
        type: "button",
        text: { type: "plain_text", text: "🚫 Veto", emoji: true },
        action_id: "ns_veto",
        value: r.requestId,
      });
    }

    if (isOwnerChange) {
      // Time-locked owner changes: Release or Cancel after veto window
      if (isTimeLocked) {
        buttons.push({
          type: "button",
          text: { type: "plain_text", text: "🔓 Release", emoji: true },
          style: "primary",
          action_id: "ns_release",
          value: r.requestId,
        });
      }
      buttons.push({
        type: "button",
        text: { type: "plain_text", text: "🗑 Cancel", emoji: true },
        style: "danger",
        action_id: "ns_owner_cancel",
        value: r.requestId,
      });
    }

    if (buttons.length > 0) {
      blocks.push({ type: "actions", elements: buttons });
    }
  }

  return blocks;
}

/** Builds the edited card after a terminal status event from BullMQ. */
export function buildCompletedCard(r: ApprovalCardInput): any[] {
  return buildApprovalCard(r);
}
