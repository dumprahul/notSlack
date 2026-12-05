/**
 * modal/swap-modal.ts — the Block Kit MODAL (a native Slack popup) for composing
 * a swap. This is the INTERACTIVE surface: real dropdowns + a number input.
 *
 * Flow (Approach A): user says "swap [1 ETH to USDC]" -> we open THIS modal,
 * pre-filled with whatever was parsed from their text -> they tweak + submit ->
 * Slack sends a view_submission we read values from -> we post the swap card.
 *
 * We stash the channel + thread in private_metadata so the submit handler knows
 * WHERE to post the resulting card.
 */

const TOKENS = ["ETH", "WETH", "USDC", "USDT", "DAI"];

function tokenOptions() {
  return TOKENS.map((t) => ({
    text: { type: "plain_text", text: t } as const,
    value: t,
  }));
}

function initialToken(token: string) {
  const t = token.toUpperCase();
  if (!TOKENS.includes(t)) return undefined;
  return { text: { type: "plain_text", text: t } as const, value: t };
}

export function buildSwapModal(opts: {
  fromToken?: string;
  toToken?: string;
  amount?: number;
  channelId: string;
  threadTs?: string;
}) {
  const fromInit = initialToken(opts.fromToken ?? "ETH");
  const toInit = initialToken(opts.toToken ?? "USDC");

  return {
    type: "modal" as const,
    callback_id: "swap_submit",
    private_metadata: JSON.stringify({ channelId: opts.channelId, threadTs: opts.threadTs }),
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
          ...(opts.amount && opts.amount > 0
            ? { initial_value: String(opts.amount) }
            : {}),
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
    ],
  };
}

/** Read the submitted values out of a view_submission payload. */
export function readSwapSubmission(view: any): {
  fromToken: string;
  toToken: string;
  amount: number;
  channelId: string;
  threadTs?: string;
} {
  const v = view.state.values;
  const amount = Number(v.amount_block.amount.value ?? 0);
  const fromToken = v.from_block.from_token.selected_option.value;
  const toToken = v.to_block.to_token.selected_option.value;
  const meta = JSON.parse(view.private_metadata || "{}");
  return { fromToken, toToken, amount, channelId: meta.channelId, threadTs: meta.threadTs };
}
