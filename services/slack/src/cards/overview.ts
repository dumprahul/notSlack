/**
 * cards/overview.ts — Block Kit blocks for /notslack overview and the App Home tab.
 *
 * Pure function: overview response data in → blocks out.
 * Shows balances, daily caps, pending requests, paused banner, supplier list.
 */

import { richText, line, bullets, txt, emoji } from "../ui/rich.js";

type TokenInfo = {
  token: string;
  balance: string;
  enabled: boolean;
  leftToday: { payments?: string; swaps?: string };
  caps: { pay?: string; swap?: string };
};

type PendingItem = {
  id: string;
  fn: string;
  status: string;
  amount?: string;
  supplier?: string;
  reason?: string;
  releaseAt?: string;
};

type SupplierInfo = {
  name: string;
  address?: string;
  autoPay: boolean;
};

export type OverviewData = {
  business: string;
  role: string;
  roles?: string[];
  paused: boolean;
  tokens: TokenInfo[];
  suppliers: SupplierInfo[];
  pending: PendingItem[];
  timeLock: { text: string };
  autoPayEnabled: boolean;
};

export function buildOverviewBlocks(d: OverviewData): any[] {
  const blocks: object[] = [];

  // Paused banner
  if (d.paused) {
    blocks.push({
      type: "header",
      text: { type: "plain_text", text: "⛔ Treasury is PAUSED", emoji: true },
    });
    blocks.push({
      type: "context",
      elements: [{ type: "mrkdwn", text: "No payments or swaps can execute until an owner unpauses." }],
    });
    blocks.push({ type: "divider" });
  }

  // Header
  blocks.push({
    type: "header",
    text: {
      type: "plain_text",
      text: `💰 ${d.business} · Treasury overview`,
      emoji: true,
    },
  });

  blocks.push({
    type: "context",
    elements: [
      {
        type: "mrkdwn",
        text: [
          `Role: *${d.role}*`,
          `Time-lock: *${d.timeLock.text}*`,
          `Auto-pay: *${d.autoPayEnabled ? "on" : "off"}*`,
        ].join("  ·  "),
      },
    ],
  });

  blocks.push({ type: "divider" });

  // Balances
  if (d.tokens.length > 0) {
    const balanceItems = d.tokens
      .filter((t) => t.enabled)
      .map((t) => [
        emoji("coin"),
        txt("  "),
        txt(`${t.balance} ${t.token}`, { bold: true }),
        txt(`  (pay cap: ${t.caps.pay ?? "—"}, today left: ${t.leftToday.payments ?? "—"})`, { italic: true }),
      ]);

    blocks.push(
      richText([
        line([emoji("bar_chart"), txt("  Balances", { bold: true })]),
        bullets(balanceItems),
      ])
    );
  }

  // Suppliers
  if (d.suppliers.length > 0) {
    const supplierItems = d.suppliers.map((s) => [
      emoji(s.autoPay ? "repeat" : "bust_in_silhouette"),
      txt("  " + s.name + (s.autoPay ? "  (auto-pay)" : "")),
    ]);
    blocks.push({ type: "divider" });
    blocks.push(
      richText([
        line([emoji("office"), txt("  Suppliers", { bold: true })]),
        bullets(supplierItems),
      ])
    );
  }

  // Pending
  if (d.pending.length > 0) {
    const pendingItems = d.pending.map((p) => {
      const label = p.supplier
        ? `${p.fn} · ${p.amount ?? ""} → ${p.supplier}`
        : `${p.fn}${p.amount ? ` · ${p.amount}` : ""}`;
      return [
        emoji("hourglass_flowing_sand"),
        txt("  "),
        txt(label),
        txt("  " + p.id.slice(0, 8) + "…", { code: true }),
      ];
    });
    blocks.push({ type: "divider" });
    blocks.push(
      richText([
        line([emoji("inbox_tray"), txt("  Pending (", { bold: true }), txt(String(d.pending.length)), txt(")", { bold: true })]),
        bullets(pendingItems),
      ])
    );
  } else {
    blocks.push({ type: "divider" });
    blocks.push(
      richText([line([emoji("white_check_mark"), txt("  No pending requests", { italic: true })])])
    );
  }

  return blocks;
}
