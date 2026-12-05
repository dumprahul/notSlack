import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN, type Wallet } from "@notslack/blox";
import { connect } from "@notslack/db";
import { createRelayer } from "./relayer.ts";
import { relayWorker } from "./queue.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} missing`); })();
const rpc = http(process.env.RPC_URL);
const broadcaster = createWalletClient({ account: privateKeyToAccount(need("RELAYER_KEY") as Hex), chain: CHAIN, transport: rpc }) as Wallet; // KMS in prod
const relayer = createRelayer({
  sql: connect(),
  client: createPublicClient({ chain: CHAIN, transport: rpc }),
  broadcaster,
  signerUrl: process.env.SIGNER_URL ?? "http://127.0.0.1:7401",
  signerSecret: need("SIGNER_SHARED_SECRET"),
});
relayWorker(relayer, { url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" });
console.log(`relayer up, broadcaster ${broadcaster.account.address}`);
