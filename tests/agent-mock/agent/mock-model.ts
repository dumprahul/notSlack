/**
 * agent/mock-model.ts — a FAKE chat model that behaves like an LLM doing
 * tool-calling, but is deterministic and needs no API key.
 *
 * It implements just enough of LangChain's chat-model interface for LangGraph:
 * given the conversation, it returns an AIMessage that EITHER calls a tool
 * (with parsed args) OR replies with text.
 *
 * SWAP POINT: later, replace this whole file with a real model, e.g.
 *   import { ChatAnthropic } from "@langchain/anthropic";
 *   export const model = new ChatAnthropic({ model: "claude-..." }).bindTools(allTools);
 * ...and nothing else in the agent changes.
 */

import { AIMessage, type BaseMessage } from "@langchain/core/messages";

// Pull the latest human text out of the message list.
function lastUserText(messages: BaseMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.getType() === "human") return String(m.content).toLowerCase();
  }
  return "";
}

// Very small deterministic "parser" standing in for the LLM's reasoning.
function decide(text: string): AIMessage {
  // --- intent: balances (a READ) ---
  if (/balance|funds|treasury|how much/.test(text)) {
    return new AIMessage({
      content: "",
      tool_calls: [{ name: "get_balances", args: {}, id: "call_balances_1" }],
    });
  }

  // --- intent: pay/send (an ACTION) ---
  // e.g. "pay <@U123> 500 usdc"  or  "send 500 USDC to alice"
  if (/\bpay\b|\bsend\b|\btransfer\b/.test(text)) {
    const amount = Number(text.match(/(\d+(?:\.\d+)?)/)?.[1] ?? 0);
    const token =
      text.match(/\b(usdc|usdt|eth|dai|weth)\b/)?.[1]?.toUpperCase() ?? "USDC";
    // recipient: a slack mention <@U...> if present, else a bare word after "to"
    const mention = text.match(/<@([a-z0-9]+)>/i)?.[0];
    const named = text.match(/to\s+(@?\w+)/)?.[1];
    const recipient = mention ?? named ?? "unknown";

    return new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "create_payment",
          args: { recipient, amount, token },
          id: "call_pay_1",
        },
      ],
    });
  }

  // --- fallback: plain text reply, no tool ---
  return new AIMessage({
    content:
      "I can check balances or create a payment. Try: “what's our balance?” or “pay @alice 500 USDC”.",
  });
}

/**
 * A minimal object that LangGraph can call like a model.
 * We only need `.invoke(messages)` -> AIMessage for our graph.
 */
export const mockModel = {
  async invoke(messages: BaseMessage[]): Promise<AIMessage> {
    const text = lastUserText(messages);
    return decide(text);
  },
};
