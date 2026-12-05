// notSlack's vault functions as Bloxchain sees them, and the action sets from spec §7 / bloxchain-reference §7.
import { toFunctionSelector, type Hex } from "viem";
import { TxAction as A } from "@bloxchain/sdk";

export const SIG = {
  createBusiness:
    "createBusiness(bytes32,(address,uint16,uint8,bool,(address,(bool,uint128,uint128,uint128,uint128,uint128,uint128,uint128,uint128,uint128,uint128))[],address[],(address,address,uint256)[],((address,address,uint24,int24,address),bool,bool)[]))",
  pay: "pay(bytes32,address,address,uint256,bytes32,uint64)",
  payLarge: "payLarge(bytes32,address,address,uint256,bytes32,uint64)",
  agentSwap: "agentSwap(bytes32,(address,address,uint24,int24,address),bool,uint256,uint64)",
  pause: "pause()",
} as const;

export const SEL = Object.fromEntries(
  Object.entries(SIG).map(([k, v]) => [k, toFunctionSelector(v)]),
) as Record<keyof typeof SIG, Hex>;

export const OP_NAME: Record<keyof typeof SIG, string> = {
  createBusiness: "NOTSLACK_CREATE_BUSINESS",
  pay: "NOTSLACK_PAY",
  payLarge: "NOTSLACK_PAY_LARGE",
  agentSwap: "NOTSLACK_AGENT_SWAP",
  pause: "NOTSLACK_PAUSE",
};

/** Steps each function may EVER use (REGISTER_FUNCTION supportedActions). */
export const ACTIONS: Record<keyof typeof SIG, number[]> = {
  // one signature (owner signs request+approve, broadcaster submits)
  createBusiness: [A.SIGN_META_REQUEST_AND_APPROVE, A.EXECUTE_META_REQUEST_AND_APPROVE],
  // SIGNED path: on-chain request, signed approval, on-chain or signed cancel
  pay: [
    A.EXECUTE_TIME_DELAY_REQUEST,
    A.EXECUTE_TIME_DELAY_CANCEL,
    A.SIGN_META_APPROVE,
    A.EXECUTE_META_APPROVE,
    A.SIGN_META_CANCEL,
    A.EXECUTE_META_CANCEL,
  ],
  // DELAY_ONLY: request, wait 24h, approve on-chain; vetoable on-chain or by signature. No signed approval.
  payLarge: [
    A.EXECUTE_TIME_DELAY_REQUEST,
    A.EXECUTE_TIME_DELAY_APPROVE,
    A.EXECUTE_TIME_DELAY_CANCEL,
    A.SIGN_META_CANCEL,
    A.EXECUTE_META_CANCEL,
  ],
  agentSwap: [A.SIGN_META_REQUEST_AND_APPROVE, A.EXECUTE_META_REQUEST_AND_APPROVE],
  pause: [A.SIGN_META_REQUEST_AND_APPROVE, A.EXECUTE_META_REQUEST_AND_APPROVE],
};

export const bitmap = (actions: number[]) => actions.reduce((b, a) => b | (1 << a), 0);
