import { createPublicClient, http } from "viem";
import { CHAIN } from "@notslack/blox";
import { connect } from "@notslack/db";
import { relayQueue } from "@notslack/relayer";
import { createOrchestrator } from "./orchestrator.ts";
import { createOrchestratorServer } from "./server.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} missing`); })();
const { enqueue } = relayQueue({ url: process.env.REDIS_URL ?? "redis://127.0.0.1:6379" });
const orchestrator = createOrchestrator({
  sql: connect(),
  client: createPublicClient({ chain: CHAIN, transport: http(process.env.RPC_URL) }),
  enqueue,
});
const port = Number(process.env.ORCHESTRATOR_PORT ?? 7400);
createOrchestratorServer(orchestrator, need("ORCHESTRATOR_SHARED_SECRET")).listen(port, "127.0.0.1", () => console.log(`orchestrator on :${port}`));
