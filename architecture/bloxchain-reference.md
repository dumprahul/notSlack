# Bloxchain reference for notSlack

Condensed from docs.bloxchain.app (read 5 Dec 2026). The protocol pages there are pinned to `contracts-v1.0.0` (commit `99beac2d`), but npm is on **major 2** (`@bloxchain/contracts` 2.0.0, `@bloxchain/sdk` 2.0.2), which matches the live official deployments (catalog `createx-v1.1.0`). Where the two disagree, the code at the npm version wins. Check every method name against the installed SDK.

Section 7 maps all of this onto the notSlack spec (v2).

---

## 1. What Bloxchain is

- A **smart account** (`BasicAccount`) is an on-chain contract. It holds assets and acts **only** through governed requests.
- Two front doors to the same contract:
  - the hosted **Platform** (bloxchain.app)
  - the **Protocol SDK** (`@bloxchain/sdk` + viem)
- The chain enforces the rules. The Platform, the SDK and our backend are never trusted to authorise anything.
- It is non-custodial, and there are no Bloxchain API keys. The SDK signs with the caller's own keys.
- The core is audited by Nethermind (NM_0828, core framework only). BasicFactory/BasicAccount are built on the audited core but are **outside** that audit scope. Status: Beta.

### Contract layers (one address, three components)
```
EngineBlox (library: SecureOperationState, tx lifecycle, RBAC, schemas, whitelists, meta-tx)
   └ BaseStateMachine (shared facade, views, meta-tx helpers, CEI + non-reentrancy)
        ├ SecureOwnable   – owner / broadcaster / recovery / time lock
        ├ RuntimeRBAC     – custom roles, wallets, per-function permissions
        └ GuardController – function schemas, target whitelists, guarded execution
Account (BasicAccount) = all three wired together
```
In the SDK, `SecureOwnable`, `RuntimeRBAC` and `GuardController` are all constructed with the **same account address**.

---

## 2. Account anatomy

| Thing | Notes |
|---|---|
| **Owner** | The wallet that **sends** the mint. Approves delayed requests and signs every config batch. |
| **Broadcaster** | 1 to 3 addresses. Submits signed meta-txs and pays their gas. **Only the first one is set at deploy**; add the rest later. Must differ from the owner. The Platform also says broadcasters must differ from **recovery**. |
| **Recovery** | Must differ from the owner. It can only **start or cancel an ownership transfer to itself**. Owner or Recovery approves after the time lock. No other powers. |
| **Time lock** | **1 to 90 days** on BasicAccount (always > 0). A change applies only to requests made after it. |
| **Custom roles** | Name + `maxWallets`. Flat: no inheritance, and permissions are the union of all roles a wallet holds. |
| **Actions** | Registered function schemas: selector, operation name/type, supported `TxAction` bitmap, `isProtected`, `handlerForSelectors`, `enforceHandlerRelations`. |
| **Allowlists** | One target list **per function selector**. An empty list allows nothing. Checks the **target contract only, never the arguments**. |

A fresh account is a **"Vault"**: 30 built-in schemas under 10 operation names, with no permissions and empty allowlists, so it can do nothing. Built-in schemas are protected. **27 of the 30 have permanent (non-revocable) grants.** Only `NATIVE_TRANSFER`, `ERC20_TRANSFER` and `ATTACHED_PAYMENT_RECIPIENT` grants can be revoked.

Built-in operations:
- `NATIVE_TRANSFER` (`__bloxchain_native_transfer__()`, 0x58e2cfdb)
- `ERC20_TRANSFER`
- `ATTACHED_PAYMENT_RECIPIENT`
- `CONTROLLER_OPERATION` (7 fns incl. `executeWithTimeLock(address,uint256,bytes4,bytes,uint256,bytes32)` 0xe85b3c5e, approve/cancel/meta variants, `requestAndApproveExecution`)
- `CONTROLLER_CONFIG_BATCH`
- `ROLE_CONFIG_BATCH`
- `OWNERSHIP_TRANSFER`, `BROADCASTER_UPDATE`, `RECOVERY_UPDATE`, `TIMELOCK_UPDATE`

### Minting (official path)
- Use `BasicFactory.cloneBlox` or `cloneBloxDeterministic`. Read the factory address from `@bloxchain/contracts/official-deployed-addresses.json` (`resolveOfficialNetwork`, `getOfficialBasicMint`), never from a constant.
- The owner **must send the tx itself** (`RestrictedOwner` otherwise). It must be an **EOA**: a mint uses ~16.16M gas against the 16,777,216 EIP-7825 cap, so Safe/4337/multicall won't fit.
- Use gas limit `basicFactorySendGasLimit(network)`.
- The deterministic address binds (minter, index, salt). Default salt 0, stepped index.
- Clones are **immutable**. Changing logic means migrating to a new account.

Official addresses (`createx-v1.1.0`, includes `base-sepolia` 84532). Verify in the JSON:

| Contract | Address |
|---|---|
| BasicFactory | `0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8` |
| BasicAccount (template, do not operate) | `0xcD82b509a099B69e612eBC8c20bBe9f900b17402` |
| EngineBlox | `0x3500b5A7B73d691b32Cec7BB7346DC16E78808a3` |
| SecureOwnableDefinitions | `0x45Daf8A1ad56F9D6095Df38E562DDDcDBc2652e7` |
| RuntimeRBACDefinitions | `0xeBF95EA80E5A5576f49b1458bAbbe5694E01C895` |
| GuardControllerDefinitions | `0xC3978841885f8C6f7B408B7264C63842d66D0b2C` |

---

## 3. Lifecycle, paths and steps

### Statuses (`TxStatus`)
`UNDEFINED → PENDING → EXECUTING → COMPLETED | FAILED`, or `PENDING → CANCELLED`. An attached payment adds `EXECUTING → PROCESSING_PAYMENT → COMPLETED`; if the payment fails, the whole tx reverts.
- There is **no APPROVED status.** Approval moves straight to EXECUTING and the call runs in the same tx.
- **FAILED** means the inner call reverted, but the outer tx still succeeds. A vault `require` failure shows up as a FAILED record, not a reverted tx.
- A delayed request **never expires**. Signed payloads expire at their deadline.

### Three execution paths
| Path | Shape | Time lock? | Calls |
|---|---|---|---|
| **Delayed release** | Request on-chain → wait `timeLockPeriodSec` → approve on-chain (executes) | **Yes** | `executeWithTimeLock(target, value, selector, params, gasLimit, opType)` then `approveTimeLockExecution(txId)`; cancel `cancelTimeLockExecution(txId)` |
| **Signed approval** | Request on-chain → approver signs off-chain → broadcaster submits | **No** | `createUnsignedMetaTransactionForExisting(txId, metaParams)` → sign → broadcaster submits the approve-meta handler |
| **One signature** | Requester signs request+approval → broadcaster submits | **No** | `createUnsignedMetaTransactionForNew` / `generateUnsignedMetaTransactionForNew` → sign → `requestAndApproveExecution(metaTx)` |

Cancel works from any PENDING state:
- on-chain: `EXECUTE_TIME_DELAY_CANCEL`
- signed: `SIGN_META_CANCEL` + `EXECUTE_META_CANCEL` by a broadcaster

Signed cancellation works on a request made through the delayed path, as long as the schema supports those actions.

### The nine `TxAction` steps (enum order 0–8)
| # | TxAction | Phase |
|---|---|---|
| 0 | `EXECUTE_TIME_DELAY_REQUEST` | Request |
| 1 | `EXECUTE_TIME_DELAY_APPROVE` | Approval |
| 2 | `EXECUTE_TIME_DELAY_CANCEL` | Approval (cancel) |
| 3 | `SIGN_META_REQUEST_AND_APPROVE` | Request |
| 4 | `SIGN_META_APPROVE` | Approval |
| 5 | `SIGN_META_CANCEL` | Approval (cancel) |
| 6 | `EXECUTE_META_REQUEST_AND_APPROVE` | Execute (broadcaster) |
| 7 | `EXECUTE_META_APPROVE` | Execute (broadcaster) |
| 8 | `EXECUTE_META_CANCEL` | Execute (broadcaster) |

(The order is inferred from the docs' listings and the `0b111` = request/approve/cancel example. Confirm against the SDK enum.)

---

## 4. Permission model: four checks, all on-chain

A step succeeds only if **all** of these hold:
1. **Role membership.** The wallet holds a role (`ADD_WALLET`).
2. **Action permission.** That role has the `TxAction` bit on the **execution selector** (for example `vault.pay`).
3. **Gate.** That role **also** has the action on the **handler selector**, i.e. the GuardController entry point actually called (`executeWithTimeLock`, `approveTimeLockExecution`, `requestAndApproveExecution`, meta-approve, meta-cancel, …). The engine checks `hasActionPermission` for **both** selectors. If the handler schema has `enforceHandlerRelations`, the execution selector must also be listed in the handler's `handlerForSelectors`.
4. **Allowlist.** The target is on `functionTargetWhitelist[executionSelector]`. Special case: `target == address(this)` is allowed by the engine, but GuardController blocks it except for system macros.

Notes:
- The schema's `supportedActionsBitmap` limits which steps can exist for a function. A function registered without `SIGN_META_APPROVE` can never be approved by signature. This is how we make a function "delay-only" or "one-signature-only".
- **Gates are permanent.** Gate grants sit on CONTROLLER_OPERATION schemas, which are non-revocable. The only way to clear them is to delete the custom role. Protected-role gates can never be cleared.
- To change an existing grant, remove and add in the **same batch**. Re-adding reverts with `ResourceAlreadyExists`.
- `removeFunctionFromRole` reverts with `GrantNotRevocable` when the schema's `isGrantRevocable` is false.
- Delisting a target or unregistering a function while requests that use it are **PENDING** means those requests can't complete or cancel until it is restored. Clear the queue first. Unregistering does not clear stale whitelist rows; they come back if the function is re-registered.

### Configuration batches
Both kinds are **one-signature only**: the owner signs `SIGN_META_REQUEST_AND_APPROVE` and a broadcaster submits. They **apply instantly, with no time lock.**

| Batch | Submit | Actions |
|---|---|---|
| Guard config (`CONTROLLER_CONFIG_BATCH`) | `GuardController.guardConfigBatchRequestAndApprove` | `ADD_TARGET_TO_WHITELIST(bytes4 sel, address target)`, `REMOVE_TARGET_FROM_WHITELIST`, `REGISTER_FUNCTION(string sig, string opName, uint8[] supportedActions)`, `UNREGISTER_FUNCTION` |
| Role config (`ROLE_CONFIG_BATCH`) | `RuntimeRBAC.roleConfigBatchRequestAndApprove` | `CREATE_ROLE(string name, uint256 maxWallets, FunctionPermission[])`, `REMOVE_ROLE`, `ADD_WALLET(bytes32 role, address)`, `REVOKE_WALLET`, `ADD_FUNCTION_TO_ROLE(bytes32 role, {selector, grantedActionsBitmap, handlerForSelectors})`, `REMOVE_FUNCTION_FROM_ROLE` |

- Encode with `guardConfigBatchExecutionParams` / `roleConfigBatchExecutionParams` against the **definitions contracts** (addresses from the catalog). Helpers: `encodeAddTargetToWhitelist`, `encodeAddFunctionToRole`, `createBitmapFromActions`, `getBitValue`.
- Gas envelopes: `GAS_ENVELOPE.guardConfigBatch` / `.roleConfigBatch`.
- There are on-chain caps (`MAX_BATCH_SIZE`, `MAX_ROLES`, `MAX_FUNCTIONS`), so big setups may need to be split into several batches.
- Role hash = `keccak256(abi.encodePacked(name))`.
- `handlerForSelectors`: use `bytes4(0)` for a plain execution selector, or list the handler selectors. Follow the repo's `scripts/sanity-sdk/provision-account.ts`. It is the canonical, idempotent provisioner (read first, then write only what is missing).

### Security / ownership changes (SecureOwnable)
| Change | Mechanism |
|---|---|
| Transfer ownership | Recovery requests → time lock → owner or Recovery approves. Only Recovery cancels. The destination is always the Recovery address as it was at request time. |
| Update recovery | One-sig meta: owner signs, broadcaster submits (`updateRecoveryRequestAndApprove`) |
| Update time lock | One-sig meta (`updateTimeLockRequestAndApprove`) |
| Add/replace broadcaster | **Request → approve.** Owner requests (`updateBroadcasterRequest`), then either the owner approves after the time lock, or the owner signs an approval that a broadcaster submits (`updateBroadcasterApprovalWithMetaTx`) |

---

## 5. Meta-transactions (signed paths)

- **The contract builds the EIP-712 digest** (`generateUnsignedMetaTransactionForNew/Existing`, or SDK `createUnsigned…`).
- Sign it with either:
  - `MetaTransactionSigner.signMetaTransactionWithWallet` (signTypedData with the SDK's `META_TX_DOMAIN`/`META_TX_TYPES`), or
  - `account.sign({ hash: message })` for local keys.
- **Never `personal_sign` / EIP-191.** Recovery is a plain `ecrecover`, so signers must be **EOAs** (no ERC-1271 on the Base shell).
- `createMetaTxParams(handlerContract, handlerSelector, action, deadline, maxGasPrice, signer)`:
  - **The deadline is a duration in seconds**, not a timestamp.
  - `maxGasPrice` 0 means no cap.
- **Handler binding.** `handlerSelector` must equal the `msg.sig` of the function the broadcaster calls, and `handlerContract` must equal the account. You can't reroute a signature through a different entry point.
- **Nonces are per signer and sequential** (`getSignerNonce`). One signer's payloads must be submitted **in order**, so queue them per signer.
- **No revocation.** A signed payload stays valid until its deadline or until the signer's nonce is used. Keep deadlines short.
- **Predictable `txId` in request-and-approve.** The new txId comes from the public `txCounter`, so someone can front-run to break a signature that pinned a txId. Re-sign if that happens.
- After any submit, call `waitForTransactionAndAssertInner(res)` (throws if any inner record FAILED), then `readInnerOutcomes(receipt)`. Never trust a mined outer receipt alone.
- Permissioned views revert `NoPermission(0x0)` without a wallet client, so build readers with one.

### Events (for the Indexer)
- `TransactionEvent(uint256 indexed txId, bytes4 indexed functionHash, TxStatus status, address indexed requester, address target, bytes32 operationType, bytes32 resultHash)`
- `TxExecutionResult(uint256 indexed txId, bytes result)`
- Config changes emit `ComponentEvent(bytes4 functionSelector, bytes data)`.
- There is also an optional `eventForwarder`. It is wrapped in try/catch and can fail silently, so it is **not** reliable.

---

## 6. Limits, gotchas, security stance

- Signed paths **skip the time lock by design**. The signature is the authorisation. Only Delayed release waits.
- Governed flows cost more gas than plain transfers. Whoever submits pays.
- Attached payments (`executeWithPayment`, Allowed Payees) are all-or-nothing and don't support fee-on-transfer tokens. The owner has no default grant on `executeWithPayment`. **We don't need this.**
- Bloxchain's guidance for AI agents: "a person broadcasts". Don't give an agent the Broadcaster role. Agents sign with narrowly permitted keys.
- Bloxchain cannot roll back an executed tx. Incident response is:
  1. cancel pendings
  2. revoke roles
  3. rotate broadcaster
  4. Recovery takes ownership if needed
- The Platform (bloxchain.app) can open any account by address read-only: `https://bloxchain.app/workspace/<chainId>/<address>`. That's a useful free admin and audit view of `0xGov`.

---

## 7. Mapping to the notSlack spec

### 7.1 How a vault call actually travels
The vault is an **external target** called through `CONTROLLER_OPERATION`:
- `executeWithTimeLock(VAULT, 0, SEL.pay, abiArgs, gasLimit, OP_PAY)` for a request, **or**
- `requestAndApproveExecution(metaTx{target: VAULT, executionSelector: SEL.agentSwap, …})` for one signature.

Inside the vault, `msg.sender` is the account (`0xGov`), so `onlyGov` works as designed.

Setup per vault function:
1. Guard batch: `REGISTER_FUNCTION("pay(bytes32,address,address,uint256,bytes32,uint64)", "PAY", <allowed TxActions>)` + `ADD_TARGET_TO_WHITELIST(SEL.pay, VAULT)`.
2. Role batch: grant each role the step bits on `SEL.pay` **and** the matching gate on the handler selector it will call.

`value` is 0 for every vault call. The vault spends its own ETH.

### 7.2 Answers to spec §16 ("Verify before building")
| Spec question | Answer from the docs |
|---|---|
| Official addresses for 84532 / SDK names | `base-sepolia` is in catalog `createx-v1.1.0` (addresses in §2). SDK major 2. Some names in our spec are from older docs (`createUnsignedMetaTransactionForNew` vs `generateUnsignedMetaTransactionForNew`; both appear). Check against the installed package. |
| Custom functions with delay-only / one-sig-only action sets | **Yes.** `REGISTER_FUNCTION` takes the supported `TxAction` list, and steps outside it can never be granted or used. |
| OWNER_ROLE one-sig on createBusiness; gates inside the role batch | **Yes in principle.** Gates are just `ADD_FUNCTION_TO_ROLE` on the handler selector, in the same role batch. Owner already has system gates; custom roles need explicit handler grants. Exact `handlerForSelectors` wiring needs the spike. |
| Signed cancel on a delayed `payLarge` | **Yes.** `txCancellationWithMetaTx` works on any PENDING record, if the schema includes `SIGN_META_CANCEL` + `EXECUTE_META_CANCEL` (our DELAY_ONLY set does). |
| Meera as second broadcaster at deploy | **No.** Only the first broadcaster is written at deploy. Add the second with `updateBroadcasterRequest` + owner's signed approval (one extra passkey tap) or a 24h wait. Also, the Platform rejects broadcaster == recovery. Meera is recovery, so she probably **can't also be a broadcaster** (see 7.3). |
| Removing a supplier while a payment is pending | Removing a **vault supplier** (`setRecipient`) is our contract and doesn't touch Bloxchain, so a veto still works. Separately: never delist `VAULT` from the Bloxchain whitelist or unregister a vault selector while requests are pending, or they can't be cancelled. |
| Minimum time lock on BasicAccount | **1 day** (range 1–90 days). The "1 hour" applies only to custom deploys. 24h is fine. |
| ERC-1271 | Not on the Base shell. Web3 shell only via a custom-network factory. Signers stay **plain EOAs**, so Privy server wallets are right. |
| Privy raw-digest signing | Not covered by Bloxchain's docs. Two options: Privy `secp256k1_sign` on the raw digest, or (preferred) typed-data signing with the SDK's `META_TX_DOMAIN`/`META_TX_TYPES` via a Privy-backed viem account. Never personal_sign. Verify in the spike. |
| Chainlink feed / Uniswap v4 | Outside Bloxchain. Still open. |

### 7.3 Spec changes these findings force
1. **Meera's roles.** Bloxchain says broadcaster ≠ recovery. The Platform checks this at deploy; assume the contract may too until the spike proves otherwise. Options:
   - give Meera a **second** Privy wallet for broadcasting, or
   - drop "backup broadcaster" and rely on the GUARDIAN pause going through the relayer.

   Also, broadcaster #2 needs a separate SecureOwnable update after deploy.
2. **Onboarding step 3.** Deploy with `broadcaster = relayer` only. Adding the backup broadcaster is an extra step (owner request + owner signed approval, so one more tap) or waits 24h.
3. **Gates are permanent.** Every custom role (REQUESTER, FAST_APPROVER, AI_AGENT, VETOER, GUARDIAN…) gets permanent handler gates. To fully cut off a compromised **agent**:
   - `REVOKE_WALLET` takes its address out of the role (instant, works), **and**
   - `REMOVE_FUNCTION_FROM_ROLE` on vault selectors works only if those custom schemas are grant-revocable (unknown; spike).

   Design the roles so revoking the wallet is enough. Never rely on removing a gate.
4. **Config batches are instant.** Role/guard batches skip the 24h window (already noted in spec §9.2). Arjun's passkey is a hot key for policy. Optional extra safety: the Risk Agent watches `ComponentEvent` and alerts on any role or whitelist change.
5. **Indexer must handle FAILED.** A vault revert (cap exceeded, paused, not a supplier) becomes a **FAILED record inside a successful tx**, and the signer's nonce is still used. The Slack card must show "❌ rejected by vault: <reason>", decoded from `TxExecutionResult`.
6. **Nonce queues.** There is one sequential nonce per signer (Priya, each agent, Meera). The Relayer must serialise each signer's ops, and a stuck or expired payload blocks that signer's later ones until it is re-signed.
7. **The agent one-sig path goes against Bloxchain's guidance** ("a person broadcasts"). It's a deliberate choice for us: caps live in the vault, and AI_AGENT only has one-sig on `agentSwap`/`agentAutoPay`. Write that down in the threat model.
8. **Request-and-approve txId griefing.** Don't put a predicted txId into app logic. Read it from `TransactionEvent` in the receipt.
9. **Batch size.** The spec's single guard batch (≈12 registrations + whitelist entries) and single role batch (8 roles + wallets + gates) may hit `MAX_BATCH_SIZE`. Plan to split them. That costs extra passkey taps unless several batches are signed in one go (each signature is a separate nonce, so Arjun signs N payloads in order).
10. **Version pinning.** Use `@bloxchain/sdk` and `@bloxchain/contracts` **major 2**, locked versions, with addresses read from the catalog JSON.

### 7.4 Base Sepolia spike results (5 Dec 2026, see `spike/README.md`)
Account `0xd95e…e2c9`, vault `0x48Ae…1560` created through it.
- [x] Mint BasicAccount on 84532 from an EOA: 16,156,001 gas. (Privy embedded EOA + passkey UX still to try in P7.)
- [x] Recovery **can** be a broadcaster on-chain (the ≠ rule is a bloxchain.app UI check only). Added via owner request + owner-signed approval, no 24h wait. Recovery **can** hold a custom role (GUARDIAN) and paused the vault.
- [x] `REGISTER_FUNCTION` for external selectors + whitelist + `executeWithTimeLock` / signed approve / `requestAndApproveExecution` end to end. Wiring: execution grant `handlerForSelectors=[self]` + gate on the handler `handlerForSelectors=[handler]`; broadcaster needs EXECUTE_META bits on each vault selector.
- [x] Handler selectors (v2): approve-meta `0x532abced` (`approveTimeLockExecutionWithMetaTx`), cancel-meta `0x4420bbdc` (`cancelTimeLockExecutionWithMetaTx`), `requestAndApproveExecution` `0xde0df793`, `executeWithTimeLock` `0xe85b3c5e`.
- [x] `isGrantRevocable` = **true** on our registered functions.
- [x] `MAX_BATCH_SIZE` = 200. Real limit is gas: ~350–500k per action, so the full setup needs 2–3 owner-signed batches.
- [ ] Privy server-wallet signature verifies on-chain → P5 (local-key EIP-712 signatures verified fine).
- [x] Signed cancel on a delayed request works; FAILED inner record decodes from `TxExecutionResult` (`AboveFastCap()`).
- [x] Whitelisting a not-yet-deployed (CREATE2-predicted) vault works.
- [ ] Delayed approve after 24h: queued (txId 16), release with `spike/08-paylarge-release.ts` after 2026-12-06 13:14 UTC.

**Corrections to 7.3 from the spike:** item 1 (Meera) — no spec change needed on-chain, she can be recovery + broadcaster (extra owner signature after deploy). Item 3 — removing vault grants also works (revocable), so agent cut-off has two levers. Item 9 — split by gas, not by `MAX_BATCH_SIZE`. New: `ROLES` constants in SDK 2.0.2 are double-encoded; `GAS_ENVELOPE.guardConfigBatch` is too small (FAILED with empty data = out of gas).
