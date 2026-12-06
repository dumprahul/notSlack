import { readFileSync } from "node:fs";
import { createPublicClient, http } from "viem";
import { baseSepolia } from "viem/chains";
const rep = JSON.parse(readFileSync(new URL("./out/agent-live-report.json", import.meta.url), "utf8"));
const c = createPublicClient({ chain: baseSepolia, transport: http() });
let ok = 0;
for (const l of rep.ledger) {
  const r = await c.getTransactionReceipt({ hash: l.hash }).catch(() => null);
  console.log(`${r?.status === "success" ? "✅" : "❌"} ${l.hash} block ${r?.blockNumber ?? "?"} ${l.kind ?? l.fn ?? ""} ${l.amount ?? ""} ${l.token ?? ""}`);
  if (r?.status === "success") ok++;
}
console.log(`${ok}/${rep.ledger.length} confirmed on Base Sepolia`);
