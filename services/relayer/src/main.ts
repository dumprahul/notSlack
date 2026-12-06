import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN, type Wallet } from "@notslack/blox";
import { connect, businessById } from "@notslack/db";
import { PrivyBackend, privyConfigFromEnv } from "@notslack/signer";
import { createRelayer } from "./relayer.ts";
import { relayWorker } from "./queue.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} missing`); })();
const rpc = http(process.env.RPC_URL);
const broadcaster = createWalletClient({ account: privateKeyToAccount(need("RELAYER_KEY") as Hex), chain: CHAIN, transport: rpc }) as Wallet; // KMS in prod
const sql = connect();
// businesses that chose a dedicated broadcaster in setup submit with their own Privy server wallet
const privyConfig = privyConfigFromEnv();
const privy = privyConfig ? new PrivyBackend(privyConfig) : undefined;
const own = new Map<string, Wallet>();
async function broadcasterFor(businessId: string): Promise<Wallet | undefined> {
  const b = await businessById(sql, businessId);
  if (!b?.broadcaster_ref) return undefined;
  if (!privy) throw new Error(`business ${businessId} has its own broadcaster but Privy isn't configured (PRIVY_APP_ID / PRIVY_APP_SECRET)`);
  let w = own.get(b.broadcaster_ref);
  if (!w) own.set(b.broadcaster_ref, (w = createWalletClient({ account: await privy.account(b.broadcaster_ref), chain: CHAIN, transport: rpc }) as Wallet));
  return w;
}
const relayer = createRelayer({
  sql,
  broadcasterFor,
  client: createPublicClient({ chain: CHAIN, transport: rpc }),
  broadcaster,
  signerUrl: process.env.SIGNER_URL ?? "http://127.0.0.1:7401",
  signerSecret: need("SIGNER_SHARED_SECRET"),
});
relayWorker(relayer, { url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" });
console.log(`relayer up, broadcaster ${broadcaster.account.address}`);
