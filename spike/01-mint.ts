// Spike 01: fund the test wallets and mint a BasicAccount ("0xGov") from the owner EOA via the official BasicFactory.
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import { parseEther, formatEther } from "viem";
import {
  BasicFactory,
  resolveOfficialNetwork,
  getOfficialBasicMint,
  basicFactorySendGasLimit,
  ROLES,
} from "@bloxchain/sdk";
import { chain, publicClient, wallet, addr, load, save, sdk, settle, roleHash } from "./lib.ts";

const s = load();
const owner = addr("OWNER");

// 1) Gas money for wallets that send transactions themselves.
const topUps: Array<[Parameters<typeof addr>[0], string]> = [
  ["BROADCASTER", "0.01"],
  ["REQUESTER", "0.002"],
  ["RECOVERY", "0.002"],
];
for (const [who, amount] of topUps) {
  const bal = await publicClient.getBalance({ address: addr(who) });
  if (bal < parseEther(amount) / 2n) {
    const hash = await wallet("OWNER").sendTransaction({ to: addr(who), value: parseEther(amount) });
    await publicClient.waitForTransactionReceipt({ hash });
    console.log(`funded ${who} ${amount} ETH (${hash})`);
  }
}

// 2) Official BasicFactory from the catalog (never a constant).
const network = resolveOfficialNetwork(official as any, chain.id);
const { factory: factoryAddress } = getOfficialBasicMint(network);
const gasLimit = basicFactorySendGasLimit(network);
console.log("network", network.key ?? network.name ?? chain.id, "factory", factoryAddress, "send gas", gasLimit);
const factory = new BasicFactory(publicClient as any, wallet("OWNER") as any, factoryAddress, chain, gasLimit);

let gov = s.gov as `0x${string}` | undefined;
if (!gov) {
  const index = BigInt(s.mintIndex ?? 0);
  const predicted = await factory.predictClone({ deployer: owner, initialOwner: owner, index });
  const code = await publicClient.getCode({ address: predicted });
  if (code && code !== "0x") throw new Error(`index ${index} already used at ${predicted}; bump mintIndex in out/state.json`);
  console.log("predicted 0xGov", predicted);

  const res = await factory.cloneBloxDeterministic(
    {
      initialOwner: owner,
      broadcaster: addr("BROADCASTER"),
      recovery: addr("RECOVERY"),
      timeLockPeriodSec: 86_400n,
      index,
    },
    { from: owner },
  );
  const receipt = await settle("mint", res.hash);
  gov = factory.cloneAddressFromReceipt(receipt as any) ?? predicted;
  save({ gov, mintTx: res.hash, mintGasUsed: receipt.gasUsed });
}

// 3) Read the account back.
const { so, rbac } = sdk(gov!, "OWNER");
const info = {
  gov,
  owner: await so.owner(),
  broadcasters: await so.getBroadcasters(),
  recovery: await so.getRecovery(),
  timeLockSec: await so.getTimeLockPeriodSec(),
  protocolVersion: await so.protocolVersion(),
  supportedFunctions: (await so.getSupportedFunctions()).length,
  supportedRoles: (await so.getSupportedRoles()).length,
};
console.log(info);
console.log("owner role perms:", (await rbac.getActiveRolePermissions(roleHash("OWNER_ROLE"))).length);
console.log("owner ETH left:", formatEther(await publicClient.getBalance({ address: owner })));
console.log(`view: https://bloxchain.app/workspace/${chain.id}/${gov}`);
save({ account: info });
