# P1 · Bloxchain spike (Base Sepolia, 5 Dec 2026)

Throwaway scripts that prove the notSlack ↔ Bloxchain wiring on the live network before we write `@notslack/blox` (P4).
SDK: `@bloxchain/sdk@2.0.2`, `@bloxchain/contracts@2.0.0` (pinned exactly), viem 2.58.

```bash
cd spike && npm install
# spike/.env (gitignored): RPC_URL, OWNER_PK (= contracts deployer), BROADCASTER/RECOVERY/REQUESTER/APPROVER/AGENT/VETOER/SUPPLIER_PK
npx tsx 01-mint.ts          # fund test wallets, mint BasicAccount (0xGov)
npx tsx 02-inspect.ts       # dump built-in permissions + handler schemas
npx tsx 03-guard.ts         # register vault fns + allowlist predicted vault
npx tsx 04-roles.ts         # protected-role grants + 5 custom roles
npx tsx 05-create-vault.ts  # createBusiness THROUGH 0xGov, fund vault
npx tsx 06-flows.ts         # pay / FAILED / payLarge+veto / boundaries / agentSwap / revoke / pause
npx tsx 07b-recovery-broadcaster-approve.ts
npx tsx 08-paylarge-release.ts   # run again ≥24h later
```
Addresses, txIds and gas are in `out/state.json` (no secrets).

## What's on-chain
| Thing | Address |
|---|---|
| Bloxchain account (0xGov) | `0xd95ee403ca2D1cF16cCcfEd90A2E40b9A11ee2c9` — [open in bloxchain.app](https://bloxchain.app/workspace/84532/0xd95ee403ca2D1cF16cCcfEd90A2E40b9A11ee2c9) |
| BusinessTreasury (created through 0xGov) | `0x48AeA46a6a1C7209cA4439fEB9e3c0152Dae1560` (now **paused** by the GUARDIAN test) |
| Owner | `0x0612…F4b5` (contracts deployer) |
| Broadcasters | `0xa39d…90a2`, `0x7C16…bB37` (= recovery, added in 07b) |

## Results
| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Mint from an EOA via the official BasicFactory | ✅ 16,156,001 gas (cap 16,777,216). Owner must send it. | `mintTx` |
| 2a | Can the recovery wallet also be a broadcaster? | ✅ **Yes, on-chain.** The "≠ recovery" rule is a bloxchain.app UI check only. Adding a broadcaster = owner request + owner-signed approval (no 24h wait). | 07b, txId 15 |
| 2b | Can the recovery wallet hold a custom role? | ✅ Yes (GUARDIAN), and it paused the vault with one signature | 06-G, txId 13 |
| 3 | Register an external selector + allowlist + execute end to end | ✅ pay / payLarge / agentSwap / pause / createBusiness | 03–06 |
| 4 | Handler selectors (v2) | executeWithTimeLock `0xe85b3c5e`, approveTimeLockExecution `0x805f14ab`, cancelTimeLockExecution `0x97b292fa`, approveTimeLockExecutionWithMetaTx `0x532abced`, cancelTimeLockExecutionWithMetaTx `0x4420bbdc`, requestAndApproveExecution `0xde0df793`, guard batch meta `0xc696bdee`, role batch meta `0xdfcd4035` | 02 |
| 5 | `isGrantRevocable` on our registered functions | ✅ **true** (built-in handler gates stay non-revocable) | 03 |
| 6 | `MAX_BATCH_SIZE` | **200** (MAX_ROLES 1000, MAX_FUNCTIONS 2000). Gas is the real limit (below). | EngineBlox |
| 7 | Privy server-wallet signature | ⏳ Not tested (no Privy app yet). We signed EIP-712 with local keys via `MetaTransactionSigner`; Privy must produce the same raw-digest signature → test in P5. | — |
| 8a | Signed cancel on a delayed request (veto) | ✅ VETOER signature cancelled a pending `payLarge` | txId 9 |
| 8b | Vault revert → FAILED record, reason decodable | ✅ outer tx success, inner FAILED, `TxExecutionResult` decodes to `AboveFastCap()` with the vault ABI | txId 8 |
| 9 | Allowlist the CREATE2-predicted vault before it exists | ✅ whitelisted with no code; `createBusiness` through 0xGov then landed exactly there | 03, 05 |
| — | DELAY_ONLY really means delay only | ✅ signed approve refused for FAST_APPROVER **and owner** (`NoPermission`); early on-chain approve → `BeforeReleaseTime` | 06-C |
| — | Role boundaries | ✅ requester can't approve, agent can't approve or pause, approver can't request (`SignerNotAuthorized` / `NoPermission`) | 06-D/E |
| — | Agent one-sig swap; output stays in vault | ✅ 1 USDC → 0.9999 OpenUSD in the vault | txId 11 |
| — | Cut off an agent | ✅ `REVOKE_WALLET` is instant; next agent one-sig is refused | 06-F |
| — | `payLarge` on-chain approve **after** 24h | ⏳ queued as txId 16, releasable 2026-12-06 13:14 UTC → `08-paylarge-release.ts` | — |

## How permissions must be wired (copy this in P4)
For every vault selector we register (`enforceHandlerRelations = true`, `handlerForSelectors = [itself]`):
- **Execution grant** on the vault selector, `handlerForSelectors = [vault selector]`, with the step bits that role uses.
- **Gate** on the GuardController handler the role calls, `handlerForSelectors = [handler selector]`:
  requester → `executeWithTimeLock` [0] · approver → approve-meta [4] · vetoer → cancel-meta [5] · agent/guardian → `requestAndApproveExecution` [3].
- **Broadcaster** already has the handler gates [6,7,8]; it still needs the EXECUTE_META bits **on each vault selector** (6 for one-sig fns, 7/8 for approve/cancel). Protected roles (OWNER, BROADCASTER) accept these grants.
- **Owner** already has every handler gate; it needs execution grants only (createBusiness [3], payLarge [0,1,2]).

## Gotchas found
1. **SDK bug:** `ROLES.OWNER_ROLE` etc. in `@bloxchain/sdk@2.0.2` are double-encoded (hex of the hash *string*). Compute `keccak256("OWNER_ROLE")` ourselves.
2. **Batch gas, not batch size, is the limit.** ~350–500k gas per action (10-action guard batch 5.06M; 21-action role batch 7.71M). Base Sepolia's per-tx cap is 16.7M, so the full Nimbus setup needs **2–3 owner signatures**, not one.
3. **`GAS_ENVELOPE.guardConfigBatch` (1M) is too small**: the batch ran out of gas → recorded **FAILED with empty revert data**, outer tx still "success". Size the inner `gasLimit` from the action count, and treat empty-data FAILED as out-of-gas in the Indexer.
4. Every submission must check the inner status (`readInnerOutcomes`); a mined receipt says nothing.
5. Gas per flow (broadcaster/requester pays): request ≈ 507k, signed approve ≈ 330k (262k when FAILED), signed cancel ≈ 190k, agentSwap ≈ 903k, pause ≈ 396k, createBusiness ≈ 2.76M.
