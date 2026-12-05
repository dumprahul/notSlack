// Onboarding steps 3 → 9 (spec §9) as one resumable function: mint 0xGov, guard batches, role batches,
// createBusiness through 0xGov, read back. The owner signs every batch (passkey in the portal: any DigestSigner);
// the broadcaster submits. Pass the `state` you saved last time and a run picks up where it stopped.
import type { Address, Hex } from "viem";
import { BusinessFactoryAbi } from "./abi/BusinessFactory.ts";
import { mintAccount } from "./account.ts";
import { planGuardConfig, planRoleConfig } from "./config.ts";
import { NOTSLACK, checkTimeLock, type ReadClient } from "./constants.ts";
import { Blox, createBusinessCall, type DigestSigner, type Wallet } from "./flows.ts";
import { BloxReader } from "./reader.ts";
import { readBack, type ReadBackReport } from "./readback.ts";
import type { Org } from "./roles.ts";
import { buildInitConfig, businessId, type BusinessSetup } from "./vault.ts";

export interface OnboardState {
  gov?: Address;
  vault?: Address;
  mintTx?: Hex;
  createBusinessTx?: Hex;
  guardGas?: string[];
  roleGas?: string[];
}

export interface OnboardInput {
  client: ReadClient;
  /** Sends the mint tx (pays ~16.2M gas) — the owner's own wallet. */
  ownerWallet: Wallet;
  /** Signs the config batches and createBusiness (passkey in production). */
  ownerSigner: DigestSigner;
  broadcaster: Wallet;
  org: Org;
  slug: string;
  setup: BusinessSetup;
  /** Account index for the owner (one owner can run several businesses). */
  index?: bigint;
  /**
   * One time lock for every delayed path (payLarge, setters, unpause, ownership transfer): 1 to 90 days, default 24h.
   * Set at mint; changed later only with `timeLockUpdateCall` (owner signature, applies to new requests).
   */
  timeLockSec?: bigint;
  state?: OnboardState;
  save?: (s: OnboardState) => void;
  log?: (...a: unknown[]) => void;
}

export async function onboardBusiness(i: OnboardInput): Promise<{ gov: Address; vault: Address; report: ReadBackReport; state: OnboardState }> {
  const log = i.log ?? (() => {});
  if (i.timeLockSec !== undefined) checkTimeLock(i.timeLockSec);
  const st: OnboardState = { ...(i.state ?? {}) };
  const save = (p: Partial<OnboardState>) => {
    Object.assign(st, p);
    i.save?.(st);
  };
  if (i.ownerSigner.address.toLowerCase() !== i.org.owner.toLowerCase()) throw new Error("ownerSigner is not org.owner");

  // step 3: mint
  if (!st.gov) {
    log("step 3 · mint Bloxchain account");
    const m = await mintAccount(i.client, i.ownerWallet, { broadcaster: i.org.broadcasters[0], recovery: i.org.recovery, index: i.index, timeLockSec: i.timeLockSec });
    save({ gov: m.gov, mintTx: m.hash });
    log(`  0xGov ${m.gov} gas ${m.gasUsed}`);
  }
  const gov = st.gov!;
  const blox = new Blox(i.client, gov);
  const reader = new BloxReader(i.client, gov, i.org.owner);
  const vault = (await i.client.readContract({ address: NOTSLACK.BusinessFactory, abi: BusinessFactoryAbi, functionName: "predictVault", args: [gov] })) as Address;
  save({ vault });

  // steps 4 + 7: batches. The planners diff against chain state, so a rerun only sends what is missing.
  async function apply(step: string, batches: Awaited<ReturnType<typeof planGuardConfig>>) {
    log(`${step}: ${batches.length} batch(es)`);
    const gas: string[] = [];
    for (const b of batches) {
      const signed = await blox.sign(await blox.prepareBatch(i.org.owner, b), i.ownerSigner);
      const s = await blox.submitBatch(i.broadcaster, b.kind, signed);
      gas.push(s.gasUsed.toString());
      log(`  ${b.kind}: ${b.actions.length} actions, gasUsed ${s.gasUsed}`);
    }
    return gas;
  }
  const guardGas = await apply("step 4 · guard config", await planGuardConfig(reader, { factory: NOTSLACK.BusinessFactory, vault }));
  if (guardGas.length) save({ guardGas });
  const roleGas = await apply("step 7 · role config", await planRoleConfig(reader, i.org));
  if (roleGas.length) save({ roleGas });

  // step 8: createBusiness through 0xGov
  const code = await i.client.getCode({ address: vault });
  if (!code || code === "0x") {
    log("step 8 · createBusiness through 0xGov");
    const m = await blox.signOneSig(i.ownerSigner, createBusinessCall(NOTSLACK.BusinessFactory, businessId(i.slug), buildInitConfig(i.setup)));
    const s = await blox.submitOneSig(i.broadcaster, m);
    save({ createBusinessTx: s.hash });
    log(`  vault ${vault} gas ${s.gasUsed}`);
  }

  // step 9: read back
  const pools = i.setup.pools && Object.fromEntries(i.setup.pools.filter((p) => p.staff).map((p, n) => [`#${n}`, p.key]));
  const report = await readBack(i.client, { gov, vault, factory: NOTSLACK.BusinessFactory, org: i.org, timeLockSec: i.timeLockSec, pools });
  return { gov, vault, report, state: st };
}
