# @notslack/blox

notSlack ↔ Bloxchain integration (spec §12). Pure functions + viem. No business logic, no keys at rest.
Pinned: `@bloxchain/sdk@2.0.2`, `@bloxchain/contracts@2.0.0` (catalog createx-v1.1.0), viem 2.58.

```bash
npm install                 # from the repo root (npm workspaces)
npm test -w @notslack/blox  # 13 unit tests, offline
npm run gen:abi -w @notslack/blox    # after `forge build`, regenerates src/abi/*
npm run test:live -w @notslack/blox  # Base Sepolia exit gate (needs packages/blox/.env)
```

## Modules
| File | What |
|---|---|
| `constants.ts` | Chain, our deployed addresses, `TOKENS` (USDC, OpenUSD, ETH), catalog addresses (resolved, never hard-coded), `roleHash` (keccak; the SDK's `ROLES` are double-encoded), handler selectors, `TIME_LOCK_SEC`, `TTL` |
| `functions.ts` | All 15 governed functions: `SIG`, `SEL` (from the ABI), `OP_NAME` / `OP_TYPE` (= keccak(name)), `PATH` + `DELAY_ONLY` / `SIGNED` / `ONE_SIG` |
| `roles.ts` | `roleModel(org)`: the §8.1 matrix as data, wired with the spike's recipe (execution grant + handler gate per role; broadcaster EXECUTE_META bits; owner grants only) |
| `config.ts` | `planGuardConfig` (step 4), `planRoleConfig` (step 7): diff against chain, then **split by gas** into signable batches. Throws instead of silently widening a conflicting grant |
| `vault.ts` | `InitConfig` types, §7.1 `defaultPolicy`, `POOLS`, `buildInitConfig`, `vaultParams`, `EXEC_GAS` |
| `flows.ts` | `Blox`: `prepareNew` / `prepareExisting` → `{digest, typedData}` → `sign` / `finalize` (remote signers sign the raw digest) → `submit*`. Plus `request`, `approveAfterDelay`, `cancelOnChain`. `localSigner(pk)` now, Privy `DigestSigner` in P5 |
| `outcome.ts` | `settle()`: every write waits and reads the inner record; FAILED → `InnerFailedError` with the vault error decoded (`AboveFastCap`, …); empty data → `OutOfGasOrEmptyRevert` |
| `account.ts` | `mintAccount` (step 3, owner EOA sends ~16.16M gas), `predictGov` |
| `readback.ts` | `readBack()`: 69 checks (account, guard, roles, permission matrix, vault) → ✅/❌ list for the portal |

## Onboarding with the library
```ts
const { gov } = await mintAccount(client, ownerWallet, { broadcaster: RELAYER, recovery: MEERA });   // step 3
const blox = new Blox(client, gov), reader = new BloxReader(client, gov, OWNER);
const vault = await factory.read.predictVault([gov]);
for (const b of [...await planGuardConfig(reader, { factory: FACTORY, vault }),                       // step 4
                 ...await planRoleConfig(reader, org)]) {                                          // step 7
  const p = await blox.prepareBatch(OWNER, b);            // show b.actions[].label for review
  const m = await blox.finalize(p, await passkeySign(p.digest));
  await blox.submitBatch(relayerWallet, b.kind, m);       // throws on inner FAILED
}
const m = await blox.signOneSig(ownerSigner, createBusinessCall(FACTORY, businessId("nimbus-labs"), buildInitConfig(setup)));
await blox.submitOneSig(relayerWallet, m);                                                         // step 8
const report = await readBack(client, { gov, vault, factory: FACTORY, org });                      // step 9
```

## Live exit gate (5 Dec 2026, Base Sepolia) ✅
`test/live/onboarding.ts` minted a fresh account, ran steps 3 → 4 → 7 → 8 with only this library, and `readBack` passed **69/69**. Smoke: SIGNED `pay` of 1 OpenUSD COMPLETED; `pay` above fastCap → FAILED decoded as `AboveFastCap`; an agent's one-sig `pause` is refused.
- 0xGov `0x527b583a5028e6E8F3fd1b6d38c615421dcfdF1e` · vault `0xd4c9D8b29914851B6492f317631793eDa001C6C7`
- Gas: mint 16.16M · guard 11.79M (19 actions) + 2.58M · role 9.97M + 9.62M + 4.54M (62 actions) · createBusiness 2.76M

## Gotchas found in P4
1. **Never let `eth_estimateGas` size a tx that executes a guarded call.** An inner out-of-gas doesn't revert the outer tx, so the estimate converges on a limit where the inner record goes FAILED with empty data. The first live run hit this on a 19-action guard batch. Every `submit*` / `approveAfterDelay` now sends `gas = inner × 1.1 + 1.5M` (`outerGas`).
2. **Guard actions cost ~620k gas each, role actions ~400k.** The estimates are 750k / 500k with a 12M inner cap, so a full setup is **2 guard + 3 role batches**. With createBusiness, the owner signs **6 times** (spec §9 says 4 taps). P7 should present them as one review screen and sign them in sequence.
3. Bloxchain views are permissioned: `BloxReader` reads "as" the owner (`readAs`).
4. The owner is the admin by default, so ADMIN_REQUESTER / LARGE_APPROVER grants go on `OWNER_ROLE` (the proven path). A separate `org.admin` creates the two custom roles with their own gates instead; this is unit-tested but not yet tested live.
5. **Deviation:** the owner also gets `EXECUTE_TIME_DELAY_CANCEL` on setters / unpause so it can withdraw its own mistaken request.
