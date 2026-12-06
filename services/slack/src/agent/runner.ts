/**
 * agent/runner.ts — the entry point main.ts calls for @mentions and DMs.
 *
 * The work happens in the LangGraph workflow (graph.ts): route → specialist ⇄ tools → finish.
 * This file keeps the result shape the Slack handler already uses, and turns failures into plain messages.
 */
import type { Actor } from "../notslack.js";
import type { OverviewData } from "../cards/overview.js";
import { llmConfigured, runGraph, type Proposal } from "./graph.js";

export type { Proposal };

export type AgentResult =
  | { ok: true; text: string; toolsUsed: string[]; proposals: Proposal[]; route?: string }
  | { ok: false; error: string; code?: string };

/**
 * @param threadKey keeps the conversation: the same key (a DM, or one Slack thread) remembers earlier turns.
 */
export async function runAgent(userMessage: string, actor: Actor, context?: OverviewData, threadKey = "main"): Promise<AgentResult> {
  if (!llmConfigured()) {
    return { ok: false, error: "No LLM key (GEMINI_API_KEY, OPENAI_API_KEY or ANTHROPIC_API_KEY) is set, so the assistant is off. Slash commands still work." };
  }
  try {
    const r = await runGraph(userMessage, actor, context, threadKey);
    return { ok: true, text: r.text, toolsUsed: r.toolsUsed, proposals: r.proposals, route: r.route };
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    console.error("agent graph failed:", msg);
    if (/API key not valid|API_KEY_INVALID|permission denied/i.test(msg)) return { ok: false, error: "The Gemini API key was rejected. Check GEMINI_API_KEY." };
    if (/quota|RESOURCE_EXHAUSTED|429/i.test(msg)) return { ok: false, error: "The Gemini quota is used up for now. Try again in a minute." };
    if (/Incorrect API key|invalid_api_key/i.test(msg)) return { ok: false, error: "The OpenAI API key was rejected. Check OPENAI_API_KEY." };
    if (/insufficient_quota/i.test(msg)) return { ok: false, error: "The OpenAI account is out of quota or credits." };
    if (/credit balance/i.test(msg)) return { ok: false, error: "The Anthropic account behind this assistant is out of credits. Slash commands still work." };
    if (/401|invalid x-api-key|authentication/i.test(msg)) return { ok: false, error: "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY." };
    if (/not_found|model/i.test(msg) && /404/.test(msg)) return { ok: false, error: "The configured Claude model was not found. Check ANTHROPIC_MODEL." };
    return { ok: false, error: "Could not reach the AI. Please try again." };
  }
}
