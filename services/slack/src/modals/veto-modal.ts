/**
 * modals/veto-modal.ts — Modal for collecting a veto reason before submitting.
 * Also reused for reject-with-reason.
 */

export function buildVetoModal(opts: {
  requestId: string;
  amount: string;
  label: string;
  action: "ns_veto_confirm" | "ns_reject_confirm";
}) {
  return {
    type: "modal" as const,
    callback_id: opts.action,
    private_metadata: JSON.stringify({ requestId: opts.requestId }),
    title: {
      type: "plain_text" as const,
      text: opts.action === "ns_veto_confirm" ? "Veto request" : "Reject request",
    },
    submit: {
      type: "plain_text" as const,
      text: opts.action === "ns_veto_confirm" ? "Veto" : "Reject",
    },
    close: { type: "plain_text" as const, text: "Cancel" },
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*${opts.label}* — ${opts.amount}`,
        },
      },
      {
        type: "input",
        block_id: "reason_block",
        optional: true,
        label: { type: "plain_text", text: "Reason" },
        element: {
          type: "plain_text_input",
          action_id: "reason",
          multiline: true,
          placeholder: {
            type: "plain_text",
            text: "Explain why (shown in audit log)",
          },
        },
      },
    ],
  };
}

export function readVetoSubmission(view: any): {
  requestId: string;
  reason?: string;
} {
  const meta = JSON.parse(view.private_metadata || "{}");
  const reason = view.state.values?.reason_block?.reason?.value;
  return { requestId: meta.requestId, reason: reason || undefined };
}
