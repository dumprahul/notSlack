// Human amounts ("400", "0.3") ↔ base units, per token. Only the three supported assets exist.
import { formatUnits, parseUnits } from "viem";
import { DECIMALS, TOKENS, type TokenSymbol } from "@notslack/blox";
import { Rejected } from "./errors.ts";

const ALIASES: Record<string, TokenSymbol> = { usdc: "USDC", openusd: "OpenUSD", ousd: "OpenUSD", usdt: "OpenUSD", eth: "ETH" };

/** "usdc" → USDC. USDT is accepted as an alias: on testnet OpenUSD stands in for it. */
export function tokenSymbol(input: string): TokenSymbol {
  const t = ALIASES[input.trim().toLowerCase()];
  if (!t) throw new Rejected("UnsupportedToken", `${input} is not supported (USDC, OpenUSD, ETH)`);
  return t;
}
export function symbolOf(address: string): TokenSymbol {
  const s = (Object.keys(TOKENS) as TokenSymbol[]).find((k) => TOKENS[k].toLowerCase() === address.toLowerCase());
  if (!s) throw new Error(`unknown token address ${address}`);
  return s;
}
export function toUnits(token: TokenSymbol, amount: string): bigint {
  const a = amount.trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(a)) throw new Rejected("BadAmount", `"${amount}" is not an amount`);
  const [, frac = ""] = a.split(".");
  if (frac.length > DECIMALS[token]) throw new Rejected("BadAmount", `${token} has ${DECIMALS[token]} decimals`);
  const v = parseUnits(a, DECIMALS[token]);
  if (v <= 0n) throw new Rejected("BadAmount", "amount must be positive");
  return v;
}
export const fromUnits = (token: TokenSymbol, v: bigint) => formatUnits(v, DECIMALS[token]);
