// Shared helpers for the P1 Bloxchain spike (Base Sepolia). Throwaway code; findings go to the docs.
import "dotenv/config";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  toBytes,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import {
  SecureOwnable,
  RuntimeRBAC,
  GuardController,
  MetaTransactionSigner,
  readInnerOutcomes,
  TxAction,
  type MetaTransaction,
  type TxParams,
} from "@bloxchain/sdk";

export const chain = baseSepolia;
export const RPC = process.env.RPC_URL ?? "https://sepolia.base.org";
export const publicClient = createPublicClient({ chain, transport: http(RPC) });

export const ROLES_PK = ["OWNER", "BROADCASTER", "RECOVERY", "REQUESTER", "APPROVER", "AGENT", "VETOER", "SUPPLIER"] as const;
export type Who = (typeof ROLES_PK)[number];

export function pk(who: Who): Hex {
  const v = process.env[`${who}_PK`];
  if (!v) throw new Error(`${who}_PK missing in spike/.env`);
  return v as Hex;
}
export const account = (who: Who) => privateKeyToAccount(pk(who));
export const addr = (who: Who): Address => account(who).address;
export const wallet = (who: Who) => createWalletClient({ account: account(who), chain, transport: http(RPC) });

// ---------------------------------------------------------------- state (addresses + tx hashes only)
const OUT = new URL("./out/", import.meta.url);
const STATE = new URL("./out/state.json", import.meta.url);
export type State = Record<string, any>;
export function load(): State {
  return existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
}
export function save(patch: State) {
  if (!existsSync(OUT)) mkdirSync(OUT);
  const s = { ...load(), ...patch };
  writeFileSync(STATE, JSON.stringify(s, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  return s;
}
export function deployments(): Record<string, Address> {
  return JSON.parse(readFileSync(new URL("../contracts/deployments/84532.json", import.meta.url), "utf8"));
}

// ---------------------------------------------------------------- SDK wrappers bound to a signer
export function sdk(gov: Address, who: Who) {
  const w = wallet(who);
  return {
    so: new SecureOwnable(publicClient as any, w as any, gov, chain),
    rbac: new RuntimeRBAC(publicClient as any, w as any, gov, chain),
    guard: new GuardController(publicClient as any, w as any, gov, chain),
    signer: new MetaTransactionSigner(publicClient as any, w as any, gov, chain),
  };
}

export const opType = (name: string): Hex => keccak256(toBytes(name));
export const roleHash = (name: string): Hex => keccak256(toBytes(name));

/** Sign a NEW request-and-approve meta-tx (one signature). */
export async function signNew(
  gov: Address,
  who: Who,
  txParams: TxParams,
  handlerSelector: Hex,
  action: TxAction = TxAction.SIGN_META_REQUEST_AND_APPROVE,
  ttlSec = 600n,
): Promise<MetaTransaction> {
  const { guard, signer } = sdk(gov, who);
  const mp = await guard.createMetaTxParams(gov, handlerSelector, action, ttlSec, 0n, addr(who));
  return signer.createSignedMetaTransactionForNew(txParams, mp, addr(who), pk(who));
}

/** Sign an approval/cancel for an EXISTING pending request. */
export async function signExisting(
  gov: Address,
  who: Who,
  txId: bigint,
  handlerSelector: Hex,
  action: TxAction,
  ttlSec = 600n,
): Promise<MetaTransaction> {
  const { guard, signer } = sdk(gov, who);
  const mp = await guard.createMetaTxParams(gov, handlerSelector, action, ttlSec, 0n, addr(who));
  return signer.createSignedMetaTransactionForExisting(txId, mp, addr(who), pk(who));
}

/** Wait for a tx and print every inner Bloxchain record (COMPLETED / FAILED / CANCELLED / PENDING). */
export async function settle(label: string, hash: Hex): Promise<TransactionReceipt> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const outcomes = readInnerOutcomes(receipt);
  console.log(`  ${label}: tx ${hash} status=${receipt.status} gasUsed=${receipt.gasUsed}`);
  for (const o of outcomes) {
    console.log(
      `    inner txId=${o.txId} ${o.statusName}` +
        (o.failure ? ` failure=${o.failure.name ?? ""} ${o.failure.message ?? ""}`.slice(0, 260) : ""),
    );
  }
  return receipt;
}

/** Run a step that is EXPECTED to fail; print the decoded reason instead of throwing. */
export async function expectFail(label: string, fn: () => Promise<unknown>) {
  try {
    const r: any = await fn();
    if (r?.hash) await settle(label, r.hash);
    console.log(`  ✗ ${label}: did NOT fail`);
    return { failed: false };
  } catch (e: any) {
    const msg = String(e?.shortMessage ?? e?.message ?? e).split("\n").slice(0, 3).join(" | ");
    console.log(`  ✓ ${label}: failed as expected → ${msg.slice(0, 300)}`);
    return { failed: true, reason: msg };
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export { TxAction };
