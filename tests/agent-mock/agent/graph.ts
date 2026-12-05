/**
 * agent/graph.ts — the AGENT orchestration.
 *
 * This is the "brain" app.ts talks to. It is Slack-agnostic: it takes the
 * user's text, decides (via the mock model) whether to READ or ACT, runs the
 * tool, and returns a STRUCTURED RESULT describing what Slack should show.
 *
 * The key design point for learning: an ACTION does NOT execute here. It
 * pauses and returns a "needs approval" result. app.ts shows Approve/Reject
 * buttons; on Approve it calls `approveAction()` below to finish. That pause/
 * resume is the human-in-the-loop pattern (what LangGraph's interrupt() gives
 * you with a real LLM — here we do it explicitly so you see the shape).
 */

import { HumanMessage } from "@langchain/core/messages";
import { mockModel } from "./mock-model.js";
import { getBalances, getPending, getHistory, quoteSwap, approvePayment, rejectPayment } from "../backend/treasury.js";

// What the agent hands back to app.ts. app.ts turns this into Slack blocks.
export type AgentResult =
  | { type: "text"; text: string }
  | { type: "balances"; balances: Awaited<ReturnType<typeof getBalances>> }
  | { type: "pending"; txs: Awaited<ReturnType<typeof getPending>> }
  | { type: "history"; txs: Awaited<ReturnType<typeof getHistory>> }
  | {
      type: "needs_approval";
      action: "create_payment";
      args: { recipient: string; amount: number; token: string };
      preview: string;
    }
  | {
      type: "needs_swap";
      action: "create_swap";
      args: { fromToken: string; toToken: string; amount: number };
      quote: number; // mock estimated output amount
      preview: string;
    };

/**
 * Entry point: run one turn of the agent on the user's text.
 */
export async function runAgent(userText: string): Promise<AgentResult> {
  // 1. Ask the (mock) model what to do.
  const ai = await mockModel.invoke([new HumanMessage(userText)]);

  const toolCall = ai.tool_calls?.[0];

  // 2a. No tool -> it's a plain text reply.
  if (!toolCall) {
    return { type: "text", text: String(ai.content) };
  }

  // 2b. READ tool -> run it now and return the data.
  if (toolCall.name === "get_balances") {
    const balances = await getBalances();
    return { type: "balances", balances };
  }

  if (toolCall.name === "get_pending") {
    const txs = await getPending();
    return { type: "pending", txs };
  }

  if (toolCall.name === "get_history") {
    const txs = await getHistory();
    return { type: "history", txs };
  }

  // 2c. ACTION tool -> DO NOT execute. Return a "needs approval" result.
  if (toolCall.name === "create_payment") {
    const args = toolCall.args as {
      recipient: string;
      amount: number;
      token: string;
    };
    return {
      type: "needs_approval",
      action: "create_payment",
      args,
      preview: `Pay ${args.amount} ${args.token} to ${args.recipient}`,
    };
  }

  // 2d. SWAP action -> also pauses for approval. We compute the mock quote here
  //     so the card/modal can show the estimated output.
  if (toolCall.name === "create_swap") {
    const args = toolCall.args as {
      fromToken: string;
      toToken: string;
      amount: number;
    };
    const quote = quoteSwap(args.fromToken, args.toToken, args.amount);
    return {
      type: "needs_swap",
      action: "create_swap",
      args,
      quote,
      preview: `Swap ${args.amount} ${args.fromToken} → ~${quote.toLocaleString(undefined, {
        maximumFractionDigits: 2,
      })} ${args.toToken}`,
    };
  }

  return { type: "text", text: "I didn't understand that." };
}

/**
 * Called by app.ts when the human clicks Approve. This is the "resume" step.
 * In the real app, the Uniswap swap fires inside approvePayment().
 */
export async function approveAction(txId: string) {
  return approvePayment(txId);
}

/** Called by app.ts when the human clicks Reject. */
export async function rejectAction(txId: string) {
  return rejectPayment(txId);
}
