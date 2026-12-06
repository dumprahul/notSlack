import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAIN, type Wallet } from "@notslack/blox";
import { connect } from "@notslack/db";
import { relayQueue } from "@notslack/relayer";
import { PrivyBackend, privyConfigFromEnv } from "@notslack/signer";
import { createOrchestrator } from "./orchestrator.ts";
import { createPortal } from "./portal.ts";
import { createOrchestratorServer } from "./server.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} missing`); })();
const rpcUrl = process.env.RPC_URL;
const { enqueue } = relayQueue({ url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" });
const sql = connect();
const client = createPublicClient({ chain: CHAIN, transport: http(rpcUrl) });
const orchestrator = createOrchestrator({ sql, client, enqueue });

// The portal needs Privy (owner + team wallets) and the Relayer's broadcaster key (it submits the onboarding batches).
const privyConfig = privyConfigFromEnv();
const wallet = (pk: string) => createWalletClient({ account: privateKeyToAccount(pk as Hex), chain: CHAIN, transport: http(rpcUrl) }) as Wallet;
const portal =
  privyConfig && process.env.RELAYER_KEY
    ? createPortal({
        sql,
        client,
        rpcUrl,
        orchestrator,
        privy: new PrivyBackend(privyConfig),
        broadcaster: wallet(process.env.RELAYER_KEY),
        funder: process.env.FUNDER_PK ? wallet(process.env.FUNDER_PK) : undefined, // testnet only
        ownerSigner:
          process.env.PORTAL_SIGNER_ID && process.env.PORTAL_SIGNER_KEY
            ? { quorumId: process.env.PORTAL_SIGNER_ID, privateKey: process.env.PORTAL_SIGNER_KEY }
            : undefined,
      })
    : undefined;

const port = Number(process.env.ORCHESTRATOR_PORT ?? 7400);
createOrchestratorServer(orchestrator, need("ORCHESTRATOR_SHARED_SECRET"), portal).listen(port, "127.0.0.1", () =>
  console.log(`orchestrator on :${port}${portal ? " (portal on)" : " (portal off: set PRIVY_APP_ID, PRIVY_APP_SECRET, RELAYER_KEY)"}`),
);
