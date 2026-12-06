/** A request refused before anything is signed. `code` is the vault's error name when the vault would revert. */
export class Rejected extends Error {
  override readonly name = "Rejected";
  constructor(
    readonly code: string,
    message: string,
    readonly args: readonly unknown[] = [],
  ) {
    super(message);
  }
}

/** Plain-language text for vault / Bloxchain error names (Slack cards, MCP tool results). */
export const REASON_TEXT: Record<string, string> = {
  AboveFastCap: "above the fast-approval cap (needs a large payment behind the time lock)",
  AtOrBelowFastCap: "at or below the fast cap (use a normal payment)",
  AboveAgentCap: "above the agent's per-payment cap",
  AboveAutoCap: "above the auto-pay cap",
  AutoPayDisabled: "agent auto-pay is turned off for this business",
  InvoiceAlreadyPaid: "this invoice was already auto-paid",
  SupplierMonthlyCap: "over this supplier's monthly auto-pay cap",
  NotSupplier: "not an approved supplier on the vault",
  DailyLimit: "over today's budget for this token",
  PoolNotAllowed: "this swap pool is not allowed",
  AboveSwapCap: "above the swap cap",
  AboveAgentSwapCap: "above the agent's swap cap",
  TooManyAgentSwaps: "the agent has used today's swap count",
  TokenDisabled: "this token is disabled",
  IsPaused: "the treasury is paused",
  RequestUsed: "duplicate request",
  Expired: "the request expired",
  BadSwapOutput: "the swap returned nothing",
  BelowOracleFloor: "the pool price is worse than the oracle floor",
  // TreasuryGuardHook (enforced by the Uniswap pool itself)
  PriceDeviation: "the pool price is too far from Chainlink right now (the guard hook refused the trade)",
  SwapTooLarge: "above the guard hook's per-swap USD ceiling",
  AgentCooldown: "the agent swapped less than a minute ago (guard hook cooldown)",
  SwapperNotAllowed: "only notSlack's adapter can trade in this pool",
  HooksNotAllowed: "this pool's hook is not the approved guard hook",
  OutOfGasOrEmptyRevert: "ran out of gas",
};
export const reasonText = (code: string) => REASON_TEXT[code] ?? code;
