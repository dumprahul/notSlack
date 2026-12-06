import { createPublicClient, http } from "viem";
import { CHAIN } from "@notslack/blox";
import { connect } from "@notslack/db";
import { LocalEnvBackend, PrivyBackend, RoutingBackend, privyConfigFromEnv } from "./backend.ts";
import { createSigner } from "./service.ts";
import { createSignerServer } from "./server.ts";

const rpcUrl = process.env.RPC_URL;
const backend = new RoutingBackend({
  privy: new PrivyBackend(privyConfigFromEnv()),
  ...(process.env.SIGNER_ALLOW_LOCAL_KEYS === "true" ? { local: new LocalEnvBackend() } : {}),
});
const signer = createSigner({ sql: connect(), client: createPublicClient({ chain: CHAIN, transport: http(rpcUrl) }), backend, rpcUrl });
const port = Number(process.env.SIGNER_PORT ?? 7401);
createSignerServer(signer, process.env.SIGNER_SHARED_SECRET ?? "").listen(port, "127.0.0.1", () => console.log(`signer listening on 127.0.0.1:${port}`));
