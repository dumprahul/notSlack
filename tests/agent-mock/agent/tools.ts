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
import { getBalances, createPayment } from "../backend/treasury.js";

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

export const allTools = [getBalancesTool, createPaymentTool];
