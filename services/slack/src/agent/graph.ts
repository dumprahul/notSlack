/**
 * agent/graph.ts — the notSlack assistant as a LangGraph workflow (LangChain + Anthropic Claude).
 *
 *   START → begin → router ──► agent ⇄ tools ──► finish → END
 *
 *   begin   starts a turn: loads the short conversation memory for this thread, adds the new message
 *   router  a small, fast model picks a specialist: analyst | payments | approvals | governance | chat | all
 *   agent   the specialist (Claude with only its own tools) reads, reasons, and calls tools
 *   tools   reads run now; every change goes through the guard (guard.ts) and becomes a *proposal*, never an action
 *   finish  writes the reply and saves a compact memory of the turn
 *
 * Nothing here moves money. Proposals leave the graph and become Confirm cards in Slack (main.ts); only the
 * person's click executes them, through the backend, which enforces the on-chain roles.
 * Memory is per thread (a DM, or a Slack thread) and lives in process (MemorySaver); a restart starts fresh.
 */
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { Annotation, END, MemorySaver, START, StateGraph } from "@langchain/langgraph";
import { ChatAnthropic } from "@langchain/anthropic";
import { randomUUID } from "node:crypto";
import type { Actor } from "../notslack.js";
import type { OverviewData } from "../cards/overview.js";
import { dispatchTool, summarize } from "./dispatch.js";
import { validateProposal } from "./guard.js";
import { READ_TOOLS } from "./tools.js";
import { ROUTER_PROMPT, ROUTES, routeAllows, systemFor, toolsFor, type Route } from "./prompts.js";

export type Proposal = { tool: string; input: Record<string, any> };
type Turn = { role: "user" | "assistant"; text: string };

/** The part of a chat model the graph needs, so tests can swap in a scripted one. */
export type Invokable = { invoke(messages: BaseMessage[]): Promise<AIMessage> };
export type Models = { router: Invokable; agent: (route: Route) => Invokable };

const MAX_STEPS = 6; // model calls per turn
const MAX_PROPOSALS = 5;
const MEMORY_TURNS = 12;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const last = <T>(init: () => T) => Annotation<T>({ reducer: (_a, b) => b, default: init });

const State = Annotation.Root({
  input: last(() => ""),
  history: Annotation<Turn[]>({ reducer: (a, b) => [...a, ...b].slice(-MEMORY_TURNS), default: () => [] }),
  scratch: last<BaseMessage[]>(() => []),
  route: last<Route>(() => "all"),
  steps: last(() => 0),
  proposals: last<Proposal[]>(() => []),
  toolsUsed: last<string[]>(() => []),
  answer: last(() => ""),
});
type S = typeof State.State;

/** Per-run data (who is asking, the live snapshot) kept out of the checkpointed state. */
type Run = { actor: Actor; context?: OverviewData };
const runs = new Map<string, Run>();
const runOf = (cfg: any): Run => {
  const r = runs.get(cfg?.configurable?.runId);
  if (!r) throw new Error("agent run context missing");
  return r;
};

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((b: any) => (typeof b === "string" ? b : b?.type === "text" ? b.text : "")).join("")
      : "";

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------
export function anthropicModels(apiKey: string): Models {
  const main = new ChatAnthropic({ model: process.env.ANTHROPIC_MODEL || "claude-opus-5-5", apiKey, maxTokens: 2048 });
  const router = new ChatAnthropic({ model: process.env.ANTHROPIC_ROUTER_MODEL || "claude-haiku-5-5", apiKey, maxTokens: 16 });
  return {
    router: router as unknown as Invokable,
    agent: (route) => {
      const tools = toolsFor(route);
      return (tools.length ? main.bindTools(tools as any) : main) as unknown as Invokable;
    },
  };
}

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------
export function buildGraph(models: Models) {
  const toMessages = (h: Turn[]): BaseMessage[] => h.map((t) => (t.role === "user" ? new HumanMessage(t.text) : new AIMessage(t.text)));

  const begin = (s: S) => ({
    scratch: [...toMessages(s.history), new HumanMessage(s.input)],
    steps: 0,
    proposals: [] as Proposal[],
    toolsUsed: [] as string[],
    answer: "",
  });

  const route = async (s: S) => {
    let picked: Route = "all";
    try {
      const recent = toMessages(s.history.slice(-4));
      const res = await models.router.invoke([new SystemMessage(ROUTER_PROMPT), ...recent, new HumanMessage(s.input)]);
      const word = textOf(res.content).toLowerCase();
      picked = ROUTES.find((r) => new RegExp(`\\b${r}\\b`).test(word)) ?? "all";
    } catch (e: any) {
      console.warn("router failed, using all tools:", e?.message ?? e);
    }
    return { route: picked };
  };

  const agent = async (s: S, cfg: any) => {
    const { context } = runOf(cfg);
    const res = await models.agent(s.route).invoke([new SystemMessage(systemFor(s.route, context)), ...s.scratch]);
    return { scratch: [...s.scratch, res], steps: s.steps + 1 };
  };

  const tools = async (s: S, cfg: any) => {
    const { actor, context } = runOf(cfg);
    const ai = s.scratch[s.scratch.length - 1] as AIMessage;
    const proposals = [...s.proposals];
    const used = [...s.toolsUsed];
    const out: ToolMessage[] = [];

    for (const call of ai.tool_calls ?? []) {
      const reply = (content: unknown) => new ToolMessage({ tool_call_id: call.id ?? randomUUID(), name: call.name, content: typeof content === "string" ? content : JSON.stringify(content).slice(0, 20_000) });
      used.push(call.name);
      const args = (call.args ?? {}) as Record<string, any>;

      if (!routeAllows(s.route, call.name)) {
        out.push(reply({ error: `${call.name} is not available for this kind of request.` }));
        continue;
      }
      if (READ_TOOLS.has(call.name)) {
        try {
          out.push(reply(await dispatchTool(call.name, actor, args)));
        } catch (e: any) {
          out.push(reply({ error: e?.message ?? "backend error", code: e?.code }));
        }
        continue;
      }
      const verdict = validateProposal(call.name, args, context);
      if (!verdict.ok) {
        out.push(reply({ error: verdict.error }));
        continue;
      }
      const key = JSON.stringify([call.name, verdict.input]);
      if (proposals.some((p) => JSON.stringify([p.tool, p.input]) === key)) {
        out.push(reply({ note: "Already proposed; do not repeat it." }));
      } else if (proposals.length >= MAX_PROPOSALS) {
        out.push(reply({ error: `At most ${MAX_PROPOSALS} changes per message. Ask the user to continue in a new message.` }));
      } else {
        proposals.push({ tool: call.name, input: verdict.input });
        out.push(reply({ queued: true, note: "Shown to the user as a Confirm card; it runs only when they click it. Do not call it again." }));
      }
    }
    return { scratch: [...s.scratch, ...out], proposals, toolsUsed: used };
  };

  const finish = (s: S) => {
    const ai = [...s.scratch].reverse().find((m) => m.getType() === "ai") as AIMessage | undefined;
    const said = ai ? textOf(ai.content).trim() : "";
    const answer = said || (s.proposals.length ? "Please confirm below." : "Done.");
    const memo = s.proposals.length ? `${answer}\n[proposed: ${s.proposals.map((p) => summarize(p.tool, p.input).replace(/[*`]/g, "")).join("; ")}]` : answer;
    return { answer, history: [{ role: "user" as const, text: s.input }, { role: "assistant" as const, text: memo }] };
  };

  const afterAgent = (s: S) => {
    const ai = s.scratch[s.scratch.length - 1] as AIMessage;
    return (ai.tool_calls?.length ?? 0) > 0 && s.steps < MAX_STEPS ? "tools" : "finish";
  };

  return new StateGraph(State)
    .addNode("begin", begin)
    .addNode("router", route)
    .addNode("agent", agent)
    .addNode("tools", tools)
    .addNode("finish", finish)
    .addEdge(START, "begin")
    .addEdge("begin", "router")
    .addEdge("router", "agent")
    .addConditionalEdges("agent", afterAgent, ["tools", "finish"])
    .addEdge("tools", "agent")
    .addEdge("finish", END)
    .compile({ checkpointer: new MemorySaver() });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
let graph: ReturnType<typeof buildGraph> | undefined;
let override: Models | undefined;

/** Tests only: run the graph with scripted models. */
export function useModels(m: Models | undefined) {
  override = m;
  graph = undefined;
}

export type GraphResult = { text: string; proposals: Proposal[]; toolsUsed: string[]; route: Route };

export async function runGraph(userMessage: string, actor: Actor, context: OverviewData | undefined, threadKey: string): Promise<GraphResult> {
  if (!graph) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!override && !apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
    graph = buildGraph(override ?? anthropicModels(apiKey!));
  }
  const runId = randomUUID();
  runs.set(runId, { actor, context });
  try {
    const out = await graph.invoke(
      { input: userMessage },
      { configurable: { thread_id: `${actor.teamId}:${actor.userId}:${threadKey}`, runId }, recursionLimit: 30 },
    );
    return { text: out.answer, proposals: out.proposals, toolsUsed: out.toolsUsed, route: out.route };
  } finally {
    runs.delete(runId);
  }
}
