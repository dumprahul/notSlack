/**
 * cards/fromRequest.ts — a backend request (the `view` of an action, or a row of `requests`) → card input.
 */
import { nextText, type ApprovalCardInput } from "./approval.js";

/** What the backend returns for a request in words (describe() on the server). */
export type RequestView = {
  id: string;
  fn: string;
  status: string;
  amount?: string;
  tokenOut?: string;
  supplier?: string;
  ref?: string;
  reason?: string;
  txId?: string;
  releaseAt?: string;
  error?: string;
  requester?: string;
};

export function cardFromView(v: RequestView, extra: { txHash?: string; next?: string } = {}): ApprovalCardInput {
  const swapLike = v.fn === "swap" || v.fn === "agentSwap";
  const amount = v.amount ? (swapLike && v.tokenOut ? `${v.amount} → ${v.tokenOut}` : v.amount) : "";
  return {
    requestId: v.id,
    fn: v.fn,
    status: v.status,
    amount,
    supplier: v.supplier && !/^0x[0-9a-fA-F]{40}$/.test(v.supplier) ? v.supplier : undefined,
    requester: v.requester,
    reason: v.reason,
    next: extra.next ?? nextText(v.status, { releaseAt: v.releaseAt, txId: v.txId, error: v.error }),
    releaseAt: v.releaseAt,
    txHash: extra.txHash,
    error: v.error,
  };
}
