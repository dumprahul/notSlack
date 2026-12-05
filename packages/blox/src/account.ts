// Onboarding step 3: mint the Bloxchain account (0xGov) from the owner's EOA via the official BasicFactory.
// The owner must send this tx itself (~16.16M gas, just under Base's 16,777,216 per-tx cap).
import { type Address } from "viem";
import type { ReadClient } from "./constants.ts";
import { BasicFactory } from "@bloxchain/sdk";
import { BLOX, CHAIN, TIME_LOCK_SEC, checkTimeLock } from "./constants.ts";
import type { Wallet } from "./flows.ts";

export interface MintParams {
  /** One broadcaster at mint; extra ones (Meera) are a later request + owner-signed approval. */
  broadcaster: Address;
  recovery: Address;
  timeLockSec?: bigint;
  /** Deterministic index; bump to mint a second account from the same owner. */
  index?: bigint;
}

export function basicFactory(client: ReadClient, owner?: Wallet) {
  return new BasicFactory(client as any, owner as any, BLOX.basicFactory, CHAIN, BLOX.basicFactorySendGas);
}

export async function predictGov(client: ReadClient, owner: Address, index = 0n): Promise<Address> {
  return basicFactory(client).predictClone({ deployer: owner, initialOwner: owner, index }) as Promise<Address>;
}

export async function mintAccount(client: ReadClient, owner: Wallet, p: MintParams): Promise<{ gov: Address; hash: `0x${string}`; gasUsed: bigint }> {
  const f = basicFactory(client, owner);
  const index = p.index ?? 0n;
  const predicted = (await f.predictClone({ deployer: owner.account.address, initialOwner: owner.account.address, index })) as Address;
  const code = await client.getCode({ address: predicted });
  if (code && code !== "0x") throw new Error(`account index ${index} already minted at ${predicted}`);
  const res = await f.cloneBloxDeterministic(
    { initialOwner: owner.account.address, broadcaster: p.broadcaster, recovery: p.recovery, timeLockPeriodSec: checkTimeLock(p.timeLockSec ?? TIME_LOCK_SEC), index },
    { from: owner.account.address },
  );
  const receipt = await client.waitForTransactionReceipt({ hash: res.hash });
  if (receipt.status !== "success") throw new Error(`mint ${res.hash} reverted`);
  return { gov: (f.cloneAddressFromReceipt(receipt as any) as Address) ?? predicted, hash: res.hash, gasUsed: receipt.gasUsed };
}
