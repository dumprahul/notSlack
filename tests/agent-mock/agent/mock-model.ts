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
// Keep ORIGINAL case — Slack mentions are <@U...> with a capital U, and
// lowercasing would both break the mention and let digits in the user id
// leak into the amount parser.
function lastUserText(messages: BaseMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.getType() === "human") return String(m.content);
  }
  return "";
}

// Very small deterministic "parser" standing in for the LLM's reasoning.
function decide(text: string): AIMessage {
  const lower = text.toLowerCase(); // use for intent/keyword matching only

  // --- intent: balances (a READ) ---
  if (/balance|funds|treasury|how much/.test(lower)) {
    return new AIMessage({
      content: "",
      tool_calls: [{ name: "get_balances", args: {}, id: "call_balances_1" }],
    });
  }

  // --- intent: pending (a READ) ---
  if (/pending|waiting|queue|awaiting|to approve|need.*approv/.test(lower)) {
    return new AIMessage({
      content: "",
      tool_calls: [{ name: "get_pending", args: {}, id: "call_pending_1" }],
    });
  }

  // --- intent: history (a READ) ---
  if (/history|past|recent|activity|what happened|log/.test(lower)) {
    return new AIMessage({
      content: "",
      tool_calls: [{ name: "get_history", args: {}, id: "call_history_1" }],
    });
  }

  // --- intent: swap/trade/convert (an ACTION) ---
  // e.g. "swap 1 ETH to USDC", "trade 2 eth for dai", "convert 500 usdc to eth"
  if (/\bswap\b|\btrade\b|\bconvert\b|\bexchange\b/.test(lower)) {
    // amount = first number; tokens = the two token symbols in order.
    const amount = Number(text.match(/(\d+(?:\.\d+)?)/)?.[1] ?? 0);
    const tokens = [...text.matchAll(/\b(usdc|usdt|eth|dai|weth)\b/gi)].map((m) =>
      m[1].toUpperCase()
    );
    const fromToken = tokens[0] ?? "ETH";
    const toToken = tokens[1] ?? "USDC";

    return new AIMessage({
      content: "",
      tool_calls: [
        {
          name: "create_swap",
          args: { fromToken, toToken, amount },
          id: "call_swap_1",
        },
      ],
    });
  }

  // --- intent: pay/send (an ACTION) ---
  // e.g. "pay <@U123> 500 usdc"  or  "send 500 USDC to alice"
  if (/\bpay\b|\bsend\b|\btransfer\b/.test(lower)) {
    // Keep the FULL mention token (<@U...>) for display — Slack renders it
    // as the clickable @name. We parse amount/token from the text with the
    // mention REMOVED, so digits inside the user id can't be misread as the amount.
    const mention = text.match(/<@[A-Z0-9]+>/i)?.[0];
    const textNoMention = text.replace(/<@[A-Z0-9]+>/gi, " ");

    const amount = Number(textNoMention.match(/(\d+(?:\.\d+)?)/)?.[1] ?? 0);
    const token =
      textNoMention.match(/\b(usdc|usdt|eth|dai|weth)\b/i)?.[1]?.toUpperCase() ??
      "USDC";
    // recipient: the full <@U...> mention if present, else a bare word after "to"
    const named = textNoMention.match(/to\s+(@?\w+)/i)?.[1];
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
