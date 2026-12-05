// The ONLY things the Signer Service will sign. Each intent is typed data, never calldata or a digest:
// the service rebuilds the exact Bloxchain call itself from these fields.
import { z } from "zod";
import type { Hex } from "viem";

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "address").transform((s) => s.toLowerCase() as Hex);
const bytes32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "bytes32").transform((s) => s.toLowerCase() as Hex);
const uint = z.bigint().nonnegative();
const signerRef = z.string().regex(/^(local|privy):[A-Za-z0-9_-]+$/, "signer ref");

const payArgs = z.object({ requestKey: bytes32, token: address, to: address, amount: uint.positive(), ref: bytes32, deadline: uint });
const swapArgs = z.object({
  requestKey: bytes32,
  key: z.object({ currency0: address, currency1: address, fee: z.number().int().min(0), tickSpacing: z.number().int(), hooks: address }),
  zeroForOne: z.boolean(),
  amountIn: uint.positive(),
  deadline: uint,
});

const base = { gov: address, signer: signerRef };

export const Intent = z.union([
  /** Signed approval of a pending SIGNED-path record (FAST_APPROVER). */
  z.object({ kind: z.literal("approve"), ...base, txId: uint }),
  /** Signed cancel = veto (VETOER) or reject (FAST_APPROVER). */
  z.object({ kind: z.literal("cancel"), ...base, txId: uint }),
  /** One-signature ops: agent swap / auto-pay (AI_AGENT), pause (GUARDIAN). */
  z.object({ kind: z.literal("one_sig"), ...base, fn: z.literal("agentSwap"), args: swapArgs }),
  z.object({ kind: z.literal("one_sig"), ...base, fn: z.literal("agentAutoPay"), args: payArgs }),
  z.object({ kind: z.literal("one_sig"), ...base, fn: z.literal("pause"), args: z.object({}).strict() }),
  /** On-chain request sent from the principal's own wallet (it pays gas; the Relayer drips it). */
  z.object({ kind: z.literal("request"), ...base, fn: z.enum(["pay", "payLarge", "agentPay"]), args: payArgs }),
  z.object({ kind: z.literal("request"), ...base, fn: z.literal("swap"), args: swapArgs }),
]);
export type Intent = z.infer<typeof Intent>;

/** Which off-chain role a principal needs for each intent (Bloxchain enforces it again on-chain). */
export function requiredRoles(i: Intent): string[] {
  switch (i.kind) {
    case "approve":
      return ["FAST_APPROVER"];
    case "cancel":
      return ["VETOER", "FAST_APPROVER"];
    case "one_sig":
      return i.fn === "pause" ? ["GUARDIAN"] : ["AI_AGENT"];
    case "request":
      return i.fn === "agentPay" ? ["AI_AGENT"] : ["REQUESTER"];
  }
}
