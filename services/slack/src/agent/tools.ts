/**
 * agent/tools.ts — Anthropic tool definitions for every ns() action.
 *
 * These are passed to Claude so it can decide which orchestrator call to make
 * from free-form natural language. The app executes them via ns().
 *
 * Design: each tool maps 1:1 to a ns() action. Claude picks the tool and
 * fills in the arguments; the runner in runner.ts executes via ns().
 */

import type Anthropic from "@anthropic-ai/sdk";

export const NS_TOOLS: Anthropic.Tool[] = [
  // -------------------------------------------------------------------------
  // Read
  // -------------------------------------------------------------------------
  {
    name: "overview",
    description:
      "Get a full treasury overview: balances, suppliers, pending requests, time-lock status, " +
      "daily caps, and the caller's role. Use for any question about the current state of the " +
      "treasury (balance, funds, what's pending, who are the suppliers, is it paused, etc.).",
    input_schema: {
      type: "object",
      properties: {},
      required: [],
    },
  },

  ...(["requests", "team", "activity", "transactions", "policies"] as const).map((name) => ({
    name,
    description:
      {
        requests: "List recent payment, swap and settings requests with their status.",
        team: "List the members and AI agents with their roles and status.",
        activity: "The recent activity feed in words, including refused attempts.",
        transactions: "The recent on-chain transactions of the business, tagged.",
        policies: "The vault's per-token limits and caps.",
      }[name],
    input_schema: { type: "object" as const, properties: {}, required: [] as string[] },
  })),

  // -------------------------------------------------------------------------
  // Payments
  // -------------------------------------------------------------------------
  {
    name: "requestPayment",
    description:
      "Submit a payment request to a named supplier. The request goes into the approval queue " +
      "and needs at least one approver. Use when the user asks to pay, send, or transfer funds " +
      "to a supplier.",
    input_schema: {
      type: "object",
      properties: {
        to: {
          type: "string",
          description: "Supplier name exactly as registered (case-sensitive).",
        },
        amount: {
          type: "string",
          description: "Amount as a decimal string, e.g. \"500\" or \"1234.56\".",
        },
        token: {
          type: "string",
          description: "Token symbol: USDC, OpenUSD or ETH.",
          enum: ["USDC", "OpenUSD", "ETH"],
        },
        reason: {
          type: "string",
          description: "Optional human-readable reason for the payment.",
        },
      },
      required: ["to", "amount", "token"],
    },
  },

  // -------------------------------------------------------------------------
  // Swaps
  // -------------------------------------------------------------------------
  {
    name: "swap",
    description:
      "Submit a swap request to exchange one token for another via Uniswap. The swap goes into " +
      "the approval queue. Use when the user asks to swap, exchange, or convert one token to another.",
    input_schema: {
      type: "object",
      properties: {
        tokenIn: {
          type: "string",
          description: "Token to sell: USDC, OpenUSD or ETH.",
          enum: ["USDC", "OpenUSD", "ETH"],
        },
        tokenOut: {
          type: "string",
          description: "Token to buy: USDC, OpenUSD or ETH.",
          enum: ["USDC", "OpenUSD", "ETH"],
        },
        amountIn: {
          type: "string",
          description: "Amount of tokenIn to sell as a decimal string.",
        },
        reason: {
          type: "string",
          description: "Optional human-readable reason for the swap.",
        },
      },
      required: ["tokenIn", "tokenOut", "amountIn"],
    },
  },

  // -------------------------------------------------------------------------
  // Approvals
  // -------------------------------------------------------------------------
  {
    name: "approve",
    description:
      "Approve a pending payment or swap request by its request ID. Only approvers and owners " +
      "can call this. Use when the user says approve, confirm, or OK for a specific request.",
    input_schema: {
      type: "object",
      properties: {
        requestId: {
          type: "string",
          description: "Full UUID of the request to approve.",
        },
      },
      required: ["requestId"],
    },
  },
  {
    name: "reject",
    description:
      "Reject a pending payment or swap request. The rejection is permanent. Use when the user " +
      "asks to reject or deny a specific request.",
    input_schema: {
      type: "object",
      properties: {
        requestId: {
          type: "string",
          description: "Full UUID of the request to reject.",
        },
        reason: {
          type: "string",
          description: "Optional reason for the rejection.",
        },
      },
      required: ["requestId"],
    },
  },
  {
    name: "veto",
    description:
      "Veto a pending payment or swap request (guardian/owner only). Different from reject in " +
      "that it overrides the approval flow. Use when the user specifically says 'veto'.",
    input_schema: {
      type: "object",
      properties: {
        requestId: {
          type: "string",
          description: "Full UUID of the request to veto.",
        },
        reason: {
          type: "string",
          description: "Optional reason for the veto.",
        },
      },
      required: ["requestId"],
    },
  },

  // -------------------------------------------------------------------------
  // Time-locked release / cancel
  // -------------------------------------------------------------------------
  {
    name: "releaseTx",
    description:
      "Release a time-locked owner operation after the veto window has passed. Owner only. " +
      "Use when the user says release, execute, or confirm a time-locked transaction.",
    input_schema: {
      type: "object",
      properties: {
        requestId: {
          type: "string",
          description: "Full UUID of the time-locked request to release.",
        },
      },
      required: ["requestId"],
    },
  },
  {
    name: "ownerCancelTx",
    description:
      "Cancel a pending or time-locked owner operation before it executes. Owner only. " +
      "Use when the user says cancel for an owner-level transaction.",
    input_schema: {
      type: "object",
      properties: {
        requestId: {
          type: "string",
          description: "Full UUID of the request to cancel.",
        },
      },
      required: ["requestId"],
    },
  },

  // -------------------------------------------------------------------------
  // Treasury control
  // -------------------------------------------------------------------------
  {
    name: "pause",
    description:
      "Pause the treasury so no payments or swaps can execute. Owner or guardian only. " +
      "Use when the user asks to pause, halt, or freeze the treasury.",
    input_schema: {
      type: "object",
      properties: {
        reason: {
          type: "string",
          description: "Optional reason for the pause.",
        },
      },
      required: [],
    },
  },
  {
    name: "unpause",
    description:
      "Unpause the treasury to resume normal operation. Owner only (time-locked). " +
      "Use when the user asks to unpause, resume, or unfreeze the treasury.",
    input_schema: {
      type: "object",
      properties: {},
      required: [],
    },
  },

  // -------------------------------------------------------------------------
  // Owner: suppliers (time-locked; the team can veto during the window)
  // -------------------------------------------------------------------------
  {
    name: "addSupplier",
    description:
      "Owner only. Request adding a supplier to the allowlist (goes through the time lock and veto window). " +
      "Use when the owner asks to add or allow a supplier / payee. Needs the supplier's name and its 0x address.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Display name for the supplier." },
        address: { type: "string", description: "The supplier's 0x… address (42 characters)." },
        reason: { type: "string", description: "Optional reason." },
      },
      required: ["name", "address"],
    },
  },
  {
    name: "removeSupplier",
    description: "Owner only. Request removing a supplier (by name) from the allowlist. Time-locked like adding one.",
    input_schema: {
      type: "object",
      properties: { name: { type: "string", description: "Supplier name exactly as in the overview." }, reason: { type: "string" } },
      required: ["name"],
    },
  },
];

/** Tools that only read: run immediately. Everything else becomes a Confirm card the user must click. */
export const READ_TOOLS = new Set(["overview", "requests", "team", "activity", "transactions", "policies"]);
