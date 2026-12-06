/**
 * agent/guard.ts — deterministic checks on every change the model proposes, before a Confirm card exists.
 *
 * The model is good at understanding people, not at being exact. So whatever it proposes is checked here against
 * the live treasury snapshot: the supplier must exist, the amount must be a real number the vault holds, a request
 * id must be one that is actually pending, and so on. Short ids are expanded to full ones; supplier names are put
 * in their registered spelling. A failed check comes back to the model as a plain error so it can fix the call or
 * ask the user. The backend and the chain still enforce the real rules; this only keeps nonsense off the screen.
 */
import type { OverviewData } from "../cards/overview.js";

export type Verdict = { ok: true; input: Record<string, any> } | { ok: false; error: string };

const TOKENS = ["USDC", "OpenUSD", "ETH"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const num = (v: unknown) => Number(String(v ?? "").replace(/[, ]/g, ""));
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function amountOf(v: unknown): { ok: true; value: string; n: number } | { ok: false; error: string } {
  const n = num(v);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: `"${v}" is not a positive amount. Ask the user for the amount.` };
  return { ok: true, value: String(v).replace(/[, ]/g, ""), n };
}

function tokenOf(v: unknown): string | undefined {
  return TOKENS.find((t) => same(t, String(v ?? "")));
}

/** Turn a full or short (first 6+ hex chars) request id into the full one, from the pending list. */
function resolveRequestId(raw: unknown, snap?: OverviewData): { ok: true; id: string } | { ok: false; error: string } {
  const id = String(raw ?? "").trim().replace(/…|\.\.\./g, "");
  const pending = snap?.pending ?? [];
  if (UUID.test(id)) {
    if (snap && !pending.some((p) => p.id.toLowerCase() === id.toLowerCase())) return { ok: false, error: `Request ${id.slice(0, 8)}… is not waiting for a decision (it may already be done).` };
    return { ok: true, id };
  }
  if (!/^[0-9a-f]{6,}$/i.test(id)) return { ok: false, error: "No request id given. Read the requests first, or ask the user which one." };
  if (!snap) return { ok: false, error: "Use the full request id (read the requests first)." };
  const hits = pending.filter((p) => p.id.toLowerCase().startsWith(id.toLowerCase()));
  if (hits.length === 1) return { ok: true, id: hits[0].id };
  if (hits.length === 0) return { ok: false, error: `No pending request starts with ${id}. Pending: ${pending.map((p) => p.id.slice(0, 8)).join(", ") || "none"}.` };
  return { ok: false, error: `${id} matches ${hits.length} requests; ask the user which one.` };
}

export function validateProposal(tool: string, input: Record<string, any>, snap?: OverviewData): Verdict {
  const i = { ...input };
  const known = snap?.suppliers ?? [];
  const supplierNames = known.map((s) => s.name).join(", ") || "none";

  switch (tool) {
    case "requestPayment": {
      const a = amountOf(i.amount);
      if (!a.ok) return a;
      const token = tokenOf(i.token);
      if (!token) return { ok: false, error: `Token must be one of ${TOKENS.join(", ")}.` };
      if (snap?.paused) return { ok: false, error: "The treasury is paused, so payments cannot run. Tell the user." };
      if (snap) {
        const s = known.find((x) => same(x.name, String(i.to ?? "")));
        if (!s) return { ok: false, error: `"${i.to}" is not a registered supplier. Suppliers: ${supplierNames}.` };
        i.to = s.name;
        const bal = snap.tokens.find((t) => same(t.token, token));
        if (bal && Number.isFinite(num(bal.balance)) && a.n > num(bal.balance)) return { ok: false, error: `The vault holds ${bal.balance} ${token}, less than ${a.value}.` };
      }
      return { ok: true, input: { ...i, amount: a.value, token } };
    }
    case "swap": {
      const a = amountOf(i.amountIn);
      if (!a.ok) return a;
      const tokenIn = tokenOf(i.tokenIn);
      const tokenOut = tokenOf(i.tokenOut);
      if (!tokenIn || !tokenOut) return { ok: false, error: `Tokens must be among ${TOKENS.join(", ")}.` };
      if (tokenIn === tokenOut) return { ok: false, error: "A swap needs two different tokens." };
      if (snap?.paused) return { ok: false, error: "The treasury is paused, so swaps cannot run. Tell the user." };
      const bal = snap?.tokens.find((t) => same(t.token, tokenIn));
      if (bal && Number.isFinite(num(bal.balance)) && a.n > num(bal.balance)) return { ok: false, error: `The vault holds ${bal.balance} ${tokenIn}, less than ${a.value}.` };
      return { ok: true, input: { ...i, amountIn: a.value, tokenIn, tokenOut } };
    }
    case "approve":
    case "reject":
    case "veto":
    case "releaseTx":
    case "ownerCancelTx": {
      const r = resolveRequestId(i.requestId, snap);
      if (!r.ok) return r;
      return { ok: true, input: { ...i, requestId: r.id } };
    }
    case "pause":
      if (snap?.paused) return { ok: false, error: "The treasury is already paused." };
      return { ok: true, input: i };
    case "unpause":
      if (snap && !snap.paused) return { ok: false, error: "The treasury is not paused." };
      return { ok: true, input: i };
    case "addSupplier": {
      if (!String(i.name ?? "").trim()) return { ok: false, error: "A supplier needs a name. Ask the user." };
      if (!ADDRESS.test(String(i.address ?? ""))) return { ok: false, error: "A supplier needs a full 0x… address (42 characters). Ask the user for it; never guess one." };
      if (known.some((s) => same(s.name, i.name))) return { ok: false, error: `A supplier called "${i.name}" already exists.` };
      return { ok: true, input: { ...i, name: String(i.name).trim() } };
    }
    case "removeSupplier": {
      if (snap) {
        const s = known.find((x) => same(x.name, String(i.name ?? "")));
        if (!s) return { ok: false, error: `"${i.name}" is not a registered supplier. Suppliers: ${supplierNames}.` };
        i.name = s.name;
      }
      return { ok: true, input: i };
    }
    default:
      return { ok: false, error: `Unknown tool ${tool}.` };
  }
}
