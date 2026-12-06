// Local backend for the portal (main/): Signer, Relayer, Indexer and Orchestrator (with the portal API on) against
// Base Sepolia, Postgres and Redis on this machine.
//
//   npm run dev:stack -w @notslack/e2e        then, in main/:  npm run dev
//
// Keys come from packages/blox/.env (FUNDER_PK, BROADCASTER_PK = the Relayer, LIVE_*_PK for the gate businesses)
// and Privy from main/.env (APP_PRIVY_APP_ID / APP_PRIVY_SECRET). The shared secrets are generated once and written
// to main/.env.local (gitignored) with ORCHESTRATOR_URL, so the portal's server can call the Orchestrator.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parse } from "dotenv";
import * as db from "@notslack/db";
import { PrivyClient, generateP256KeyPair } from "@privy-io/node";
import { privateKeyToAccount } from "viem/accounts";

const root = new URL("../../", import.meta.url).pathname;
const read = (p: string) => (existsSync(root + p) ? parse(readFileSync(root + p)) : {});
const blox = read("packages/blox/.env");
const portalEnv = read("main/.env");
const local = read("main/.env.local");

const need = (k: string, v?: string) => v ?? (() => { throw new Error(`${k} missing (packages/blox/.env or main/.env)`); })();
const privyId = need("APP_PRIVY_APP_ID", portalEnv.APP_PRIVY_APP_ID ?? portalEnv.PRIVY_APP_ID);
const privySecret = need("APP_PRIVY_SECRET", portalEnv.APP_PRIVY_SECRET ?? portalEnv.PRIVY_APP_SECRET);

// secrets shared with the portal: stable across restarts
const orchSecret = local.ORCHESTRATOR_SHARED_SECRET ?? randomBytes(32).toString("hex");
const signerSecret = local.SIGNER_SHARED_SECRET ?? randomBytes(32).toString("hex");
const ORCH_PORT = Number(process.env.ORCHESTRATOR_PORT ?? 7400);
const SIGNER_PORT = Number(process.env.SIGNER_PORT ?? 7401);
// The portal's session signer: a P-256 key registered with Privy as a key quorum. Owners add it to their embedded
// wallet once (a Privy prompt in the browser); the Orchestrator then signs owner transactions with the private key.
let signerId = local.PORTAL_SIGNER_ID;
let signerKey = local.PORTAL_SIGNER_KEY;
if (!signerId || !signerKey) {
  const kp = await generateP256KeyPair();
  const q = await new PrivyClient({ appId: privyId, appSecret: privySecret }).keyQuorums().create({ public_keys: [kp.publicKey], authorization_threshold: 1, display_name: "notSlack portal (dev)" });
  signerId = q.id;
  signerKey = kp.privateKey;
  console.log(`created the portal session signer (key quorum ${signerId})`);
}

const next = { ...local, PORTAL_SIGNER_ID: signerId, PORTAL_SIGNER_KEY: signerKey, NEXT_PUBLIC_PORTAL_SIGNER_ID: signerId, ORCHESTRATOR_URL: `http://127.0.0.1:${ORCH_PORT}`, ORCHESTRATOR_SHARED_SECRET: orchSecret, SIGNER_SHARED_SECRET: signerSecret };
writeFileSync(
  root + "main/.env.local",
  "# written by services/e2e/dev-stack.ts — local only, never commit\n" + Object.entries(next).map(([k, v]) => `${k}=${v}`).join("\n") + "\n",
  { mode: 0o600 },
);

// Postgres: DATABASE_URL from the shell or main/.env (Supabase session pooler), else the local Homebrew database.
const DATABASE_URL = process.env.DATABASE_URL ?? portalEnv.DATABASE_URL ?? "postgres://localhost/notslack_dev";
console.log(`database: ${new URL(DATABASE_URL).host}`);
const sql = db.connect(DATABASE_URL);
const applied = await db.migrate(sql);
await sql.end();
if (applied.length) console.log(`migrated: ${applied.join(", ")}`);

// the gate businesses (p6-live-*) sign with local keys; portal businesses with Privy server wallets
const localKeys = Object.fromEntries(
  ["REQUESTER", "APPROVER", "AGENT", "GUARDIAN", "VETOER", "RISK"].flatMap((r) => (blox[`LIVE_${r}_PK`] ? [[`SIGNER_KEY_${r}`, blox[`LIVE_${r}_PK`]]] : [])),
);
const common = {
  PATH: process.env.PATH ?? "",
  HOME: process.env.HOME ?? "",
  RPC_URL: need("RPC_URL", process.env.RPC_URL ?? blox.RPC_URL),
  DATABASE_URL,
  REDIS_URL: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
  PRIVY_APP_ID: privyId,
  PRIVY_APP_SECRET: privySecret,
};
const services: { name: string; dir: string; env: Record<string, string> }[] = [
  { name: "signer", dir: "services/signer", env: { SIGNER_PORT: String(SIGNER_PORT), SIGNER_SHARED_SECRET: signerSecret, SIGNER_ALLOW_LOCAL_KEYS: "true", ...localKeys } },
  { name: "relayer", dir: "services/relayer", env: { RELAYER_KEY: need("BROADCASTER_PK", blox.BROADCASTER_PK), SIGNER_URL: `http://127.0.0.1:${SIGNER_PORT}`, SIGNER_SHARED_SECRET: signerSecret } },
  {
    name: "indexer",
    dir: "services/indexer",
    // addresses only (no keys): the Transactions tab names the shared relayer and funder
    env: {
      ...(blox.BROADCASTER_PK ? { RELAYER_ADDRESS: privateKeyToAccount(blox.BROADCASTER_PK as `0x${string}`).address } : {}),
      ...(blox.FUNDER_PK ? { FUNDER_ADDRESS: privateKeyToAccount(blox.FUNDER_PK as `0x${string}`).address } : {}),
    },
  },
  {
    name: "orchestrator",
    dir: "services/orchestrator",
    env: { ORCHESTRATOR_PORT: String(ORCH_PORT), ORCHESTRATOR_SHARED_SECRET: orchSecret, PORTAL_SIGNER_ID: signerId, PORTAL_SIGNER_KEY: signerKey, RELAYER_KEY: blox.BROADCASTER_PK!, ...(blox.FUNDER_PK ? { FUNDER_PK: blox.FUNDER_PK } : {}) },
  },
];

const kids: ChildProcess[] = [];
const COLORS = ["\x1b[36m", "\x1b[35m", "\x1b[33m", "\x1b[32m"];
services.forEach((s, i) => {
  const child = spawn(root + "node_modules/.bin/tsx", ["src/main.ts"], { cwd: root + s.dir, env: { ...common, ...s.env }, stdio: ["ignore", "pipe", "pipe"] });
  const tag = `${COLORS[i % COLORS.length]}${s.name.padEnd(12)}\x1b[0m`;
  const pipe = (buf: Buffer) => buf.toString().split("\n").filter(Boolean).forEach((l) => console.log(`${tag} ${l}`));
  child.stdout!.on("data", pipe);
  child.stderr!.on("data", pipe);
  child.on("exit", (code) => {
    console.log(`${tag} exited (${code}); stopping the stack`);
    stop(1);
  });
  kids.push(child);
});

function stop(code = 0) {
  for (const k of kids) if (k.exitCode === null) k.kill("SIGTERM");
  setTimeout(() => process.exit(code), 300);
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
console.log(`dev stack: orchestrator :${ORCH_PORT} (portal API on), signer :${SIGNER_PORT}; main/.env.local updated`);
