/**
 * agent/tools.ts — the TOOLS the agent can call.
 *
 * A "tool" = a named, typed wrapper around a backend function, described so an
 * LLM knows WHEN to call it and WHAT arguments it takes. The LLM can only emit
 * a tool name + JSON args; the runtime (LangGraph) actually runs the function.
 *
 * For the first slice we expose ONE READ and ONE ACTION:
 *   - get_balances   (read)   -> getBalances()
 *   - create_payment (action) -> createPayment()  [needs human approval]
 */

import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { getBalances, getPending, getHistory, createPayment, createSwap } from "../backend/treasury.js";

// ---- READ tool ------------------------------------------------------------
export const getBalancesTool = tool(
  async () => {
    const balances = await getBalances();
    // Tools return a STRING (what the model "sees"). We return JSON text.
    return JSON.stringify(balances);
  },
  {
    name: "get_balances",
    description:
      "Get the current treasury token balances. Use when the user asks about balances, funds, how much they have, or treasury status.",
    schema: z.object({}), // no arguments
  }
);

// ---- READ tool: pending transactions --------------------------------------
export const getPendingTool = tool(
  async () => {
    const pending = await getPending();
    return JSON.stringify(pending);
  },
  {
    name: "get_pending",
    description:
      "Get transactions still awaiting approval. Use when the user asks what's pending, waiting, needs approval, or in the queue.",
    schema: z.object({}),
  }
);

// ---- READ tool: transaction history ---------------------------------------
export const getHistoryTool = tool(
  async () => {
    const history = await getHistory();
    return JSON.stringify(history);
  },
  {
    name: "get_history",
    description:
      "Get past (executed or rejected) transactions. Use when the user asks for history, past payments/swaps, recent activity, or what happened.",
    schema: z.object({}),
  }
);

// ---- ACTION tool ----------------------------------------------------------
export const createPaymentTool = tool(
  async ({ recipient, amount, token }) => {
    const tx = await createPayment({ recipient, amount, token });
    return JSON.stringify(tx);
  },
  {
    name: "create_payment",
    description:
      "Create a payment request to send tokens to someone. Use when the user wants to pay, send, or transfer money/tokens to a recipient. This only CREATES a pending request; it must be approved before it executes.",
    schema: z.object({
      recipient: z
        .string()
        .describe("Who to pay — a Slack mention like <@U123> or a name."),
      amount: z.number().describe("How much to send, e.g. 500."),
      token: z
        .string()
        .describe("Which token, e.g. USDC, ETH, DAI."),
    }),
  }
);

// ---- ACTION tool: swap ----------------------------------------------------
export const createSwapTool = tool(
  async ({ fromToken, toToken, amount }) => {
    const tx = await createSwap({ fromToken, toToken, amount });
    return JSON.stringify(tx);
  },
  {
    name: "create_swap",
    description:
      "Create a token swap request (trade one token for another via Uniswap). Use when the user wants to swap, trade, convert, or exchange one token for another. This only CREATES a pending request; it must be approved before it executes.",
    schema: z.object({
      fromToken: z.string().describe("The token to sell, e.g. ETH."),
      toToken: z.string().describe("The token to buy, e.g. USDC."),
      amount: z.number().describe("How much of fromToken to swap, e.g. 1."),
    }),
  }
);

export const allTools = [getBalancesTool, getPendingTool, getHistoryTool, createPaymentTool, createSwapTool];
