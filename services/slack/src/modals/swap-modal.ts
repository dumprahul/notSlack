/**
 * modals/swap-modal.ts — Block Kit modal for /notslack swap
 *
 * Pre-filled from slash command args if provided.
 * Stashes channelId in private_metadata so the submit handler knows where to post.
 */

const TOKENS = ["USDC", "OpenUSD", "ETH"];

function tokenOptions() {
  return TOKENS.map((t) => ({
    text: { type: "plain_text" as const, text: t },
    value: t,
  }));
}

function initialOption(token?: string) {
  const t = token?.toUpperCase();
  if (!t || !TOKENS.includes(t)) return undefined;
  return { text: { type: "plain_text" as const, text: t }, value: t };
}

export function buildSwapModal(opts: {
  channelId: string;
  prefill?: { fromToken?: string; toToken?: string; amount?: string };
}) {
  const fromInit = initialOption(opts.prefill?.fromToken ?? "ETH");
  const toInit = initialOption(opts.prefill?.toToken ?? "USDC");

  return {
    type: "modal" as const,
    callback_id: "ns_swap_submit",
    private_metadata: JSON.stringify({ channelId: opts.channelId }),
    title: { type: "plain_text" as const, text: "Swap tokens" },
    submit: { type: "plain_text" as const, text: "Review swap" },
    close: { type: "plain_text" as const, text: "Cancel" },
    blocks: [
      {
        type: "input",
        block_id: "amount_block",
        label: { type: "plain_text", text: "Amount to sell" },
        element: {
          type: "number_input",
          is_decimal_allowed: true,
          action_id: "amount",
          ...(opts.prefill?.amount ? { initial_value: opts.prefill.amount } : {}),
          placeholder: { type: "plain_text", text: "e.g. 1.5" },
        },
      },
      {
        type: "input",
        block_id: "from_block",
        label: { type: "plain_text", text: "From (sell)" },
        element: {
          type: "static_select",
          action_id: "from_token",
          options: tokenOptions(),
          ...(fromInit ? { initial_option: fromInit } : {}),
        },
      },
      {
        type: "input",
        block_id: "to_block",
        label: { type: "plain_text", text: "To (buy)" },
        element: {
          type: "static_select",
          action_id: "to_token",
          options: tokenOptions(),
          ...(toInit ? { initial_option: toInit } : {}),
        },
      },
      {
        type: "input",
        block_id: "reason_block",
        optional: true,
        label: { type: "plain_text", text: "Reason (optional)" },
        element: {
          type: "plain_text_input",
          action_id: "reason",
          placeholder: { type: "plain_text", text: "e.g. rebalancing treasury" },
        },
      },
    ],
  };
}

export function readSwapSubmission(view: any): {
  fromToken: string;
  toToken: string;
  amount: string;
  reason?: string;
  channelId: string;
} {
  const v = view.state.values;
  const meta = JSON.parse(view.private_metadata || "{}");
  return {
    amount: v.amount_block.amount.value,
    fromToken: v.from_block.from_token.selected_option.value,
    toToken: v.to_block.to_token.selected_option.value,
    reason: v.reason_block.reason.value || undefined,
    channelId: meta.channelId,
  };
}
