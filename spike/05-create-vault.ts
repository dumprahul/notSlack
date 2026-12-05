// Spike 05: create the real BusinessTreasury THROUGH 0xGov (owner one-sig → broadcaster → factory.createBusiness),
// confirm it lands at the predicted (pre-whitelisted) address with governance == 0xGov, then fund it.
import { encodeAbiParameters, parseAbi, parseAbiParameters, parseEther, type Address, type Hex } from "viem";
import { GUARD_CONTROLLER_FUNCTION_SELECTORS as G } from "@bloxchain/sdk";
import { publicClient, wallet, addr, load, save, sdk, signNew, settle, deployments } from "./lib.ts";
import { SEL } from "./notslack.ts";

const st = load();
const { gov, predictedVault, opTypes } = st;
const d = deployments();
const ETH = "0x0000000000000000000000000000000000000000" as Address;
const USDC = d.USDC;
const OUSD = d.OpenUSD;

const key = (a: Address, b: Address, fee: number, spacing: number) => {
  const [c0, c1] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  return { currency0: c0, currency1: c1, fee, tickSpacing: spacing, hooks: ETH };
};
const policy = (unit: bigint) => ({
  enabled: true,
  fastCap: unit * 5n,
  dailyLimit: unit * 50n,
  agentCap: unit * 2n,
  agentDailyLimit: unit * 10n,
  autoCap: unit,
  autoDailyLimit: unit * 3n,
  swapCap: unit * 10n,
  dailySwapLimit: unit * 100n,
  agentSwapCap: unit * 2n,
  agentDailySwapLimit: unit * 10n,
});
// USDC/OpenUSD unit = 1 dollar so the spike can use small balances: fastCap = 5 USDC.
const cfg = {
  adapter: d.UniswapV4Adapter,
  maxSlippageBps: 50,
  maxAgentSwapsPerDay: 10,
  autoPayEnabled: false,
  tokens: [
    { token: USDC, policy: policy(1_000_000n) },
    { token: OUSD, policy: policy(1_000_000n) },
    { token: ETH, policy: policy(parseEther("0.0004")) },
  ],
  suppliers: [addr("SUPPLIER")],
  autoPay: [],
  pools: [
    { key: key(ETH, USDC, 500, 15), staff: true, agent: true },
    { key: key(ETH, OUSD, 500, 10), staff: true, agent: true },
    { key: key(USDC, OUSD, 100, 1), staff: true, agent: true },
  ],
};
save({ vaultConfigPools: cfg.pools });

const INIT = parseAbiParameters(
  "bytes32 businessId, (address adapter,uint16 maxSlippageBps,uint8 maxAgentSwapsPerDay,bool autoPayEnabled,(address token,(bool enabled,uint128 fastCap,uint128 dailyLimit,uint128 agentCap,uint128 agentDailyLimit,uint128 autoCap,uint128 autoDailyLimit,uint128 swapCap,uint128 dailySwapLimit,uint128 agentSwapCap,uint128 agentDailySwapLimit) policy)[] tokens,address[] suppliers,(address supplier,address token,uint256 monthlyCap)[] autoPay,((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key,bool staff,bool agent)[] pools) cfg",
);
const businessId = ("0x" + Buffer.from("notslack-spike-nimbus".padEnd(32, "\0")).toString("hex")) as Hex;

const vaultAbi = parseAbi([
  "function governance() view returns (address)",
  "function factory() view returns (address)",
  "function adapter() view returns (address)",
]);
const code = await publicClient.getCode({ address: predictedVault });
if (!code || code === "0x") {
  const metaTx = await signNew(
    gov,
    "OWNER",
    {
      requester: addr("OWNER"),
      target: d.BusinessFactory,
      value: 0n,
      gasLimit: 3_000_000n,
      operationType: opTypes.createBusiness,
      executionSelector: SEL.createBusiness,
      executionParams: encodeAbiParameters(INIT, [businessId, cfg as any]),
    },
    G.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
  );
  const { guard } = sdk(gov, "BROADCASTER");
  const res = await guard.requestAndApproveExecution(metaTx, { from: addr("BROADCASTER") });
  const r = await settle("createBusiness via 0xGov (owner one-sig, broadcaster submits)", res.hash);
  save({ createBusinessTx: res.hash, createBusinessGas: r.gasUsed });
}

const vault = predictedVault as Address;
const [governance, factory, adapter] = await Promise.all(
  (["governance", "factory", "adapter"] as const).map((fn) => publicClient.readContract({ address: vault, abi: vaultAbi, functionName: fn })),
);
console.log({ vault, governance, governanceIsGov: governance.toLowerCase() === gov.toLowerCase(), factory, adapter });

// Fund: 4 USDC, 1,000 OpenUSD (minted), 0.002 ETH.
const erc20 = parseAbi(["function transfer(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function mint(address,uint256)"]);
const bal = (t: Address) => publicClient.readContract({ address: t, abi: erc20, functionName: "balanceOf", args: [vault] });
const ow = wallet("OWNER");
if ((await bal(USDC)) === 0n) await publicClient.waitForTransactionReceipt({ hash: await ow.writeContract({ address: USDC, abi: erc20, functionName: "transfer", args: [vault, 4_000_000n] }) });
if ((await bal(OUSD)) === 0n) await publicClient.waitForTransactionReceipt({ hash: await ow.writeContract({ address: OUSD, abi: erc20, functionName: "mint", args: [vault, 1_000_000_000n] }) });
if ((await publicClient.getBalance({ address: vault })) === 0n) await publicClient.waitForTransactionReceipt({ hash: await ow.sendTransaction({ to: vault, value: parseEther("0.002") }) });
console.log("vault balances: USDC", await bal(USDC), "OpenUSD", await bal(OUSD), "ETH wei", await publicClient.getBalance({ address: vault }));
save({ vault });
