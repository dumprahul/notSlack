// Live: the pre-flight returns the vault's own reason for the P4 account (fastCap 5 OpenUSD, autoPay off).
import { config } from "dotenv";
import { readFileSync } from "node:fs";
import { createPublicClient, http, keccak256, toBytes, type Address } from "viem";
import { CHAIN, TOKENS, requestId } from "@notslack/blox";
import { preflight, Rejected } from "../../src/index.ts";

const ENV = config({ path: new URL("../../../../packages/blox/.env", import.meta.url).pathname, processEnv: {} }).parsed ?? {};
const live = JSON.parse(readFileSync(new URL("../../../../packages/blox/test/live/out/state.json", import.meta.url), "utf8"));
const client = createPublicClient({ chain: CHAIN, transport: http(ENV.RPC_URL) });
const gov = live.gov as Address, vault = live.predictedVault as Address;
const now = (await client.getBlock()).timestamp;
const stranger = "0x000000000000000000000000000000000000dEaD" as Address;
const supplier = live.supplier ?? (await import("viem/accounts")).privateKeyToAccount(ENV.LIVE_SUPPLIER_PK as `0x${string}`).address;

const cases: [string, () => Promise<void>, string | null][] = [
  ["pay 1 OpenUSD", () => preflight(client, gov, vault, "pay", [requestId(`pf-${now}-a`), TOKENS.OpenUSD, supplier, 1_000_000n, keccak256(toBytes("x")), now + 600n]), null],
  ["pay 6 OpenUSD", () => preflight(client, gov, vault, "pay", [requestId(`pf-${now}-b`), TOKENS.OpenUSD, supplier, 6_000_000n, keccak256(toBytes("x")), now + 600n]), "AboveFastCap"],
  ["pay a stranger", () => preflight(client, gov, vault, "pay", [requestId(`pf-${now}-c`), TOKENS.OpenUSD, stranger, 1_000_000n, keccak256(toBytes("x")), now + 600n]), "NotSupplier"],
  ["auto-pay (disabled)", () => preflight(client, gov, vault, "agentAutoPay", [requestId(`pf-${now}-d`), TOKENS.OpenUSD, supplier, 1n, keccak256(toBytes("y")), now + 600n]), "AutoPayDisabled"],
  ["expired deadline", () => preflight(client, gov, vault, "pay", [requestId(`pf-${now}-e`), TOKENS.OpenUSD, supplier, 1n, keccak256(toBytes("x")), now - 10n]), "Expired"],
];
let ok = true;
for (const [name, run, want] of cases) {
  let got: string | null = null;
  try { await run(); } catch (e) { if (!(e instanceof Rejected)) throw e; got = e.code; }
  const pass = got === want;
  ok &&= pass;
  console.log(`${pass ? "✔" : "✘"} ${name.padEnd(22)} → ${got ?? "would succeed"}`);
}
process.exit(ok ? 0 : 1);
