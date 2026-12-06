/**
 * agent/runner.ts — the entry point main.ts calls for @mentions and DMs.
 *
 * The work happens in the LangGraph workflow (graph.ts): route → specialist ⇄ tools → finish.
 * This file keeps the result shape the Slack handler already uses, and turns failures into plain messages.
 */
import type { Actor } from "../notslack.js";
import type { OverviewData } from "../cards/overview.js";
import { runGraph, type Proposal } from "./graph.js";

export type { Proposal };

export type AgentResult =
  | { ok: true; text: string; toolsUsed: string[]; proposals: Proposal[]; route?: string }
  | { ok: false; error: string; code?: string };

/**
 * @param threadKey keeps the conversation: the same key (a DM, or one Slack thread) remembers earlier turns.
 */
export async function runAgent(userMessage: string, actor: Actor, context?: OverviewData, threadKey = "main"): Promise<AgentResult> {
  if (!process.env.ANTHROPIC_API_KEY && process.env.NODE_ENV !== "test") {
    return { ok: false, error: "ANTHROPIC_API_KEY is not set, so the assistant is off. Slash commands still work." };
  }
  try {
    const r = await runGraph(userMessage, actor, context, threadKey);
    return { ok: true, text: r.text, toolsUsed: r.toolsUsed, proposals: r.proposals, route: r.route };
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    console.error("agent graph failed:", msg);
    if (/credit balance/i.test(msg)) return { ok: false, error: "The Anthropic account behind this assistant is out of credits. Slash commands still work." };
    if (/401|invalid x-api-key|authentication/i.test(msg)) return { ok: false, error: "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY." };
    if (/not_found|model/i.test(msg) && /404/.test(msg)) return { ok: false, error: "The configured Claude model was not found. Check ANTHROPIC_MODEL." };
    return { ok: false, error: "Could not reach the AI. Please try again." };
  }
}
