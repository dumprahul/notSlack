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
          description: "Token symbol, e.g. \"USDC\", \"USDT\", \"ETH\".",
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
          description: "Token to sell, e.g. \"ETH\", \"USDC\".",
        },
        tokenOut: {
          type: "string",
          description: "Token to buy, e.g. \"USDC\", \"ETH\".",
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
      "Unpause the treasury to resume normal operation. Owner or guardian only. " +
      "Use when the user asks to unpause, resume, or unfreeze the treasury.",
    input_schema: {
      type: "object",
      properties: {},
      required: [],
    },
  },

  // -------------------------------------------------------------------------
  // Owner settings
  // -------------------------------------------------------------------------
  {
    name: "ownerRequest",
    description:
      "Submit an owner-level configuration change — e.g., add or remove a supplier, " +
      "change token policy, enable/disable auto-pay, update swap parameters. " +
      "These are time-locked and go through the veto window. Use when the user asks to " +
      "configure the treasury, add a supplier, change limits, or update settings.",
    input_schema: {
      type: "object",
      properties: {
        fn: {
          type: "string",
          description:
            "The specific operation: \"setRecipient\", \"setTokenPolicy\", \"setAutoPay\", \"setSwapParams\".",
          enum: ["setRecipient", "setTokenPolicy", "setAutoPay", "setSwapParams"],
        },
        params: {
          type: "object",
          description:
            "Parameters for the operation. E.g. for setRecipient: {name, address}. " +
            "For setTokenPolicy: {token, maxPerTx, dailyCap}. For setAutoPay: {supplier, enabled}.",
        },
      },
      required: ["fn", "params"],
    },
  },
];
