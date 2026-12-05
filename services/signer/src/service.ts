// Signer Service core. Checks, in order: intent shape → business known (gov ↔ vault from our DB, never from the
// caller) → principal active with the right role → rebuild the call → sign → audit. It never submits meta-txs;
// it returns them to the Relayer. On-chain requests are sent from the principal's own wallet.
import { createWalletClient, http, keccak256, type Address, type Chain, type Hex } from "viem";
import { Blox, CHAIN, TTL, vaultCall, type DigestSigner, type ReadClient, type Wallet } from "@notslack/blox";
import * as db from "@notslack/db";
import type { MetaTransaction } from "@bloxchain/sdk";
import { Intent, requiredRoles } from "./intents.ts";
import type { KeyBackend } from "./backend.ts";

export class IntentRejected extends Error {
  override readonly name = "IntentRejected";
}

export type SignResult =
  | { kind: "meta"; signer: Address; metaTx: MetaTransaction; sigHash: Hex; digest: Hex }
  | { kind: "tx"; signer: Address; hash: Hex };

export interface SignerDeps {
  sql: db.Sql;
  client: ReadClient;
  backend: KeyBackend;
  rpcUrl?: string;
  chain?: Chain;
}

export function createSigner(deps: SignerDeps) {
  const chain = deps.chain ?? CHAIN;

  async function handle(raw: unknown): Promise<SignResult> {
    const parsed = Intent.safeParse(raw);
    if (!parsed.success) throw new IntentRejected(`bad intent: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const intent = parsed.data;

    const business = await db.businessByGov(deps.sql, intent.gov);
    if (!business?.vault) throw new IntentRejected(`unknown governance account ${intent.gov}`);
    const vault = business.vault as Address;

    const account = await deps.backend.account(intent.signer);
    const principal = await db.principalByAddress(deps.sql, business.id, account.address);
    if (!principal || principal.status !== "active") throw new IntentRejected(`${account.address} is not an active member of ${business.slug}`);
    if (principal.signer_ref !== intent.signer) throw new IntentRejected("signer ref does not match the principal");
    const need = requiredRoles(intent);
    if (!need.some((r) => principal.roles.includes(r))) throw new IntentRejected(`${principal.name} lacks ${need.join(" or ")} for ${intent.kind}${"fn" in intent ? ` ${intent.fn}` : ""}`);

    const blox = new Blox(deps.client, intent.gov as Address, chain);
    const signer: DigestSigner = { address: account.address, signDigest: (hash) => account.sign!({ hash }) };
    const ttl = principal.kind === "agent" ? TTL.agent : TTL.human;

    let result: SignResult;
    if (intent.kind === "request") {
      const wallet = createWalletClient({ account, chain, transport: http(deps.rpcUrl) }) as Wallet;
      const call =
        intent.fn === "swap"
          ? vaultCall(vault, "swap", [intent.args.requestKey, intent.args.key, intent.args.zeroForOne, intent.args.amountIn, intent.args.deadline])
          : vaultCall(vault, intent.fn, [intent.args.requestKey, intent.args.token, intent.args.to, intent.args.amount, intent.args.ref, intent.args.deadline]);
      result = { kind: "tx", signer: account.address, hash: await blox.sendRequest(wallet, call) };
    } else {
      let metaTx: MetaTransaction;
      if (intent.kind === "approve") metaTx = await blox.signApprove(signer, intent.txId, ttl);
      else if (intent.kind === "cancel") metaTx = await blox.signCancel(signer, intent.txId, ttl);
      else if (intent.fn === "pause") metaTx = await blox.signOneSig(signer, vaultCall(vault, "pause", []), ttl);
      else if (intent.fn === "agentSwap")
        metaTx = await blox.signOneSig(signer, vaultCall(vault, "agentSwap", [intent.args.requestKey, intent.args.key, intent.args.zeroForOne, intent.args.amountIn, intent.args.deadline]), ttl);
      else
        metaTx = await blox.signOneSig(signer, vaultCall(vault, "agentAutoPay", [intent.args.requestKey, intent.args.token, intent.args.to, intent.args.amount, intent.args.ref, intent.args.deadline]), ttl);
      result = { kind: "meta", signer: account.address, metaTx, sigHash: keccak256(metaTx.signature), digest: metaTx.message as Hex };
    }

    await db.audit(deps.sql, {
      businessId: business.id,
      actor: principal.name,
      action: `signer.${intent.kind}${"fn" in intent ? `.${intent.fn}` : ""}`,
      source: "signer",
      payload: { intent, signer: account.address, ...(result.kind === "meta" ? { sigHash: result.sigHash } : { hash: result.hash }) },
    });
    return result;
  }

  return { handle };
}
export type Signer = ReturnType<typeof createSigner>;
