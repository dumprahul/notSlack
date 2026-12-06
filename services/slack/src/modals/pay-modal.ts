/**
 * modals/pay-modal.ts — Block Kit modal for /notslack pay
 *
 * Opens when the user types /notslack pay with no args, or when they type a
 * partial command and we want them to confirm in a structured form.
 * Supplier is selected from the list returned by overview (names, not addresses).
 */

export function buildPayModal(opts: {
  suppliers: string[];
  channelId: string;
  prefill?: { supplier?: string; amount?: string; token?: string; reason?: string };
}) {
  const tokens = ["USDC", "OpenUSD", "ETH"];

  return {
    type: "modal" as const,
    callback_id: "ns_pay_submit",
    private_metadata: JSON.stringify({ channelId: opts.channelId }),
    title: { type: "plain_text" as const, text: "Request payment" },
    submit: { type: "plain_text" as const, text: "Submit" },
    close: { type: "plain_text" as const, text: "Cancel" },
    blocks: [
      {
        type: "input",
        block_id: "supplier_block",
        label: { type: "plain_text", text: "Supplier" },
        element: {
          type: "static_select",
          action_id: "supplier",
          placeholder: { type: "plain_text", text: "Select supplier" },
          options: opts.suppliers.map((s) => ({
            text: { type: "plain_text" as const, text: s },
            value: s,
          })),
          ...(opts.prefill?.supplier && opts.suppliers.includes(opts.prefill.supplier)
            ? {
                initial_option: {
                  text: { type: "plain_text" as const, text: opts.prefill.supplier },
                  value: opts.prefill.supplier,
                },
              }
            : {}),
        },
      },
      {
        type: "input",
        block_id: "amount_block",
        label: { type: "plain_text", text: "Amount" },
        element: {
          type: "plain_text_input",
          action_id: "amount",
          placeholder: { type: "plain_text", text: "e.g. 500 or 1,250.50" },
          ...(opts.prefill?.amount ? { initial_value: opts.prefill.amount } : {}),
        },
      },
      {
        type: "input",
        block_id: "token_block",
        label: { type: "plain_text", text: "Token" },
        element: {
          type: "static_select",
          action_id: "token",
          options: tokens.map((t) => ({
            text: { type: "plain_text" as const, text: t },
            value: t,
          })),
          ...(opts.prefill?.token && tokens.includes(opts.prefill.token.toUpperCase())
            ? {
                initial_option: {
                  text: { type: "plain_text" as const, text: opts.prefill.token.toUpperCase() },
                  value: opts.prefill.token.toUpperCase(),
                },
              }
            : {
                initial_option: {
                  text: { type: "plain_text" as const, text: "USDC" },
                  value: "USDC",
                },
              }),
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
          placeholder: { type: "plain_text", text: "e.g. Invoice #1042" },
          ...(opts.prefill?.reason ? { initial_value: opts.prefill.reason } : {}),
        },
      },
    ],
  };
}

export function readPaySubmission(view: any): {
  supplier: string;
  amount: string;
  token: string;
  reason?: string;
  channelId: string;
} {
  const v = view.state.values;
  const meta = JSON.parse(view.private_metadata || "{}");
  return {
    supplier: v.supplier_block.supplier.selected_option.value,
    amount: v.amount_block.amount.value,
    token: v.token_block.token.selected_option.value,
    reason: v.reason_block.reason.value || undefined,
    channelId: meta.channelId,
  };
}
