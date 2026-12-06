/**
 * agent/runner.ts — natural language agent backed by Anthropic Claude.
 *
 * Takes a free-form user message + Slack actor context, runs a tool-use loop
 * against Claude (claude-opus-5-5), and executes the chosen ns() calls.
 *
 * Returns a structured AgentResult that the Slack handler turns into a reply.
 *
 * Design principles:
 *   - Claude decides which tool to call and what args to pass.
 *   - The app executes every tool call via ns().
 *   - 422 refusals from the orchestrator are surfaced as errors, not crashes.
 *   - Max 6 tool calls per turn to prevent run-away loops.
 *   - Context (optional OverviewData) is injected as a system note so Claude
 *     can answer balance/supplier questions without an extra round-trip.
 */

import Anthropic from "@anthropic-ai/sdk";
import { ns, type Actor } from "../notslack.js";
import { NS_TOOLS } from "./tools.js";
import type { OverviewData } from "../cards/overview.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AgentResult =
  | { ok: true; text: string; toolsUsed: string[] }
  | { ok: false; error: string; code?: string };

// ---------------------------------------------------------------------------
// System prompt
// ---------------------------------------------------------------------------

const SYSTEM_BASE = `You are notSlack Assistant, an AI embedded in a Slack workspace that manages a \
crypto treasury. You help team members interact with the treasury using natural language.

You have access to tools that call the notSlack orchestrator. When the user asks you to do \
something, choose the right tool and fill in the arguments. Only call a tool when you are \
confident you have the required arguments — if something is missing (like a supplier name or \
amount), ask the user for it in plain text instead of guessing.

Tone: concise, professional, friendly. Reply in 1-3 sentences after a tool call. Never invent \
request IDs, supplier names, or amounts — use only what the user provides or what the overview \
tool returns.

If the treasury is paused, warn the user before attempting a payment or swap.

After executing a tool, summarise what happened in one sentence. If multiple tools are needed to \
answer a question (e.g., overview then act), chain them in the same turn.`;

function buildSystemPrompt(context?: OverviewData): string {
  if (!context) return SYSTEM_BASE;

  const ctxNote = `
Current treasury snapshot (fetched before this message):
- Business: ${context.business}
- Your role: ${context.role}
- Paused: ${context.paused ? "YES ⛔" : "no"}
- Tokens: ${context.tokens.map((t) => `${t.balance} ${t.token}`).join(", ") || "none"}
- Suppliers: ${context.suppliers.map((s) => s.name).join(", ") || "none"}
- Pending requests: ${context.pending.length}
`;
  return SYSTEM_BASE + "\n" + ctxNote;
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

const MAX_ITERATIONS = 6;

export async function runAgent(
  userMessage: string,
  actor: Actor,
  context?: OverviewData
): Promise<AgentResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return { ok: false, error: "ANTHROPIC_API_KEY is not set — the agent cannot run." };
  }

  const client = new Anthropic({ apiKey });

  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: userMessage },
  ];

  const toolsUsed: string[] = [];
  let iterations = 0;

  while (iterations < MAX_ITERATIONS) {
    iterations++;

    let response: Anthropic.Message;
    try {
      response = await client.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 4096,
        system: buildSystemPrompt(context),
        tools: NS_TOOLS,
        messages,
      });
    } catch (err: any) {
      console.error("Anthropic API error:", err);
      return { ok: false, error: "Could not reach the AI — please try again." };
    }

    // Append assistant turn to history
    messages.push({ role: "assistant", content: response.content });

    // --- done: no tool calls ---
    if (response.stop_reason === "end_turn") {
      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      return { ok: true, text: text || "Done.", toolsUsed };
    }

    // --- tool use ---
    if (response.stop_reason !== "tool_use") {
      // Unexpected stop (refusal, max_tokens, etc.)
      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      return { ok: true, text: text || "Done.", toolsUsed };
    }

    const toolUseBlocks = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
    );

    // Execute all tool calls, collect results
    const toolResults: Anthropic.ToolResultBlockParam[] = [];

    for (const tool of toolUseBlocks) {
      toolsUsed.push(tool.name);
      const input = tool.input as Record<string, any>;

      let resultContent: string;
      try {
        const nsResult = await dispatchTool(tool.name, actor, input);
        resultContent = JSON.stringify(nsResult);
      } catch (err: any) {
        // 422 = expected business refusal; pass the reason back to Claude so it
        // can tell the user, rather than crashing the whole agent turn.
        const reason = err?.message ?? "orchestrator error";
        resultContent = JSON.stringify({ error: reason, code: err?.code });
        console.warn(`tool ${tool.name} returned error:`, reason);
      }

      toolResults.push({
        type: "tool_result",
        tool_use_id: tool.id,
        content: resultContent,
      });
    }

    messages.push({ role: "user", content: toolResults });
  }

  // Exceeded max iterations — return whatever text Claude produced last
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const text =
    Array.isArray(lastAssistant?.content)
      ? (lastAssistant!.content as any[])
          .filter((b: any) => b.type === "text")
          .map((b: any) => b.text)
          .join("\n")
          .trim()
      : "";
  return { ok: true, text: text || "Done (max iterations reached).", toolsUsed };
}

// ---------------------------------------------------------------------------
// Tool dispatcher — maps Claude tool name → ns() call
// ---------------------------------------------------------------------------

async function dispatchTool(name: string, actor: Actor, input: Record<string, any>): Promise<any> {
  switch (name) {
    case "overview":
      return ns("overview", actor);

    case "requestPayment":
      return ns("requestPayment", actor, {
        to: input.to,
        amount: input.amount,
        token: input.token,
        reason: input.reason,
        // idempotencyKey not available here (no trigger_id); omit — orchestrator generates one
      });

    case "swap":
      return ns("swap", actor, {
        tokenIn: input.tokenIn,
        tokenOut: input.tokenOut,
        amountIn: input.amountIn,
        reason: input.reason,
      });

    case "approve":
      return ns("approve", actor, { requestId: input.requestId });

    case "reject":
      return ns("reject", actor, { requestId: input.requestId, reason: input.reason });

    case "veto":
      return ns("veto", actor, { requestId: input.requestId, reason: input.reason });

    case "releaseTx":
      return ns("releaseTx", actor, { requestId: input.requestId });

    case "ownerCancelTx":
      return ns("ownerCancelTx", actor, { requestId: input.requestId });

    case "pause":
      return ns("pause", actor, { reason: input.reason });

    case "unpause":
      return ns("unpause", actor);

    case "ownerRequest":
      return ns("ownerRequest", actor, { fn: input.fn, ...input.params });

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
