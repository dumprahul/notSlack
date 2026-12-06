---
name: privy
description: Use when building wallet infrastructure, authentication systems, or
  financial applications. Reach for Privy when you need to create embedded
  wallets, authenticate users, manage wallet controls and policies, execute
  transactions across blockchains, or build treasury and agent wallet systems.
metadata:
  mintlify-proj: privy
  version: "1.0"
---

# Privy Skill Reference

## Product summary

Privy is a programmable wallet infrastructure platform for building financial applications. It provides embedded wallets, authentication, transaction execution, and policy controls across 50+ blockchains including Ethereum, Solana, Bitcoin, and Tempo. Agents use Privy to authenticate users, create and manage wallets, execute transactions, enforce spending policies, and integrate financial flows like deposits, payouts, swaps, and yield.

**Key files and concepts:**
- **App ID and App Secret**: Found in Privy Dashboard > App settings > Basics. Required for all API calls.
- **PrivyProvider**: React wrapper component that initializes the SDK. Must wrap your app.
- **User object**: Unified identity with linked accounts (email, phone, wallets, socials).
- **Wallet**: Embedded (Privy-managed) or external (user-controlled). Owners have full control; signers have scoped permissions.
- **Policy**: Rules that constrain wallet actions (transfer limits, recipient allowlists, contract restrictions).
- **Authorization key**: Cryptographic credential that controls a wallet. Can be held by users, servers, or key quorums.

**Primary docs:** https://docs.privy.io

**SDKs:** React, React Native, Swift, Android, Flutter, Unity, NodeJS, Java, Go, Rust, Ruby, Python, REST API

**CLI:** `privy` CLI for local agent wallet development and sandbox testing.

---

## When to use

Reach for this skill when:

- **Building authentication flows**: Integrate Privy's login methods (email, SMS, passkeys, socials, wallets, Farcaster) or connect to existing auth systems via JWT.
- **Creating embedded wallets**: Provision wallets for users, organizations, or agents. Configure automatic wallet creation on login or manual creation on demand.
- **Executing transactions**: Sign and broadcast transactions on Ethereum, Solana, Tempo, Tron, Bitcoin, XRPL, and other chains.
- **Enforcing wallet policies**: Define rules that restrict transfers, limit amounts, allowlist recipients, or control smart contract interactions.
- **Managing wallet controls**: Set up owners, signers, key quorums, and multi-sig approval workflows.
- **Building financial flows**: Integrate deposits (fiat/crypto), payouts, swaps, yield farming, or card spend.
- **Building agent wallets**: Create wallets for AI agents with scoped permissions, spending limits, and policy guardrails.
- **Managing treasury operations**: Automate fund transfers, approvals, and multi-chain asset management.
- **Querying user and wallet data**: Fetch user objects, linked accounts, wallet balances, transaction history, or wallet actions.

---

## Quick reference

### Essential commands and patterns

| Task | Method/Endpoint | Notes |
|------|-----------------|-------|
| Initialize React SDK | `<PrivyProvider appId="..." clientId="...">` | Wrap your app. Check `ready` before using hooks. |
| Create user | `POST /v1/users` or `privy.users().create()` | Returns user object with unique Privy DID. |
| Create wallet | `POST /v1/wallets` or `useCreateWallet()` | Specify owner (user ID, auth key, or key quorum). |
| Send transaction | `eth_sendTransaction`, `signAndSendTransaction` | Chain-specific RPC methods. Privy signs and broadcasts. |
| Create policy | `POST /v1/policies` or dashboard | Define rules with conditions. Attach to wallet. |
| Get wallet | `GET /v1/wallets/{id}` or `useWallets()` | Returns wallet address, chain, owner, policies. |
| Get user | `GET /v1/users/{id}` or `usePrivy()` | Returns linked accounts, wallets, metadata. |
| Subscribe to webhooks | Dashboard > Webhooks or `POST /v1/webhooks` | Listen for user, wallet, transaction, and action events. |

### Authentication headers (REST API)

All REST API calls require:
```
Authorization: Basic base64(appId:appSecret)
privy-app-id: your-app-id
```

### Configuration files and environment variables

| Variable | Purpose |
|----------|---------|
| `PRIVY_APP_ID` | Your Privy app ID from dashboard |
| `PRIVY_APP_SECRET` | Your Privy app secret (keep private) |
| `PRIVY_CLIENT_ID` | Optional client ID for multi-environment apps |

### Common wallet owner patterns

| Owner type | Use case | Example |
|-----------|----------|---------|
| User ID | User-owned wallet | `{owner: {user_id: "privy:did:xxxxx"}}` |
| Authorization key | Server-controlled wallet | `{owner: {public_key: "0x..."}}` |
| Key quorum | Multi-sig approval | `{owner_id: "key-quorum-id"}` |
| Organization | Org-owned wallet | `{entity: {id: "org-id", type: "organization"}}` |

### Policy rule structure

```json
{
  "method": "eth_sendTransaction",
  "action": "ALLOW",
  "conditions": [
    {
      "field_source": "ethereum_transaction",
      "field": "value",
      "operator": "lte",
      "value": "1000000000000000000"
    }
  ]
}
```

---

## Decision guidance

### When to use embedded vs. external wallets

| Embedded wallets | External wallets |
|------------------|------------------|
| You control key management | User controls keys directly |
| Seamless onboarding UX | User brings existing wallet (MetaMask, Phantom) |
| Non-custodial (keys split, never held by Privy) | User retains full custody |
| Best for consumer apps | Best for power users, existing wallet holders |
| Automatic or on-demand creation | User connects via connector |

### When to use Privy authentication vs. JWT-based auth

| Privy authentication | JWT-based auth |
|---------------------|-----------------|
| No existing auth system | Already have auth provider (Auth0, Firebase, Cognito) |
| Want multi-method login (email, socials, wallets) | Want to keep existing auth, add wallets |
| Need MFA, passkeys, biometric | Custom auth flow required |
| Privy manages user lifecycle | Your system manages users, Privy adds wallets |

### When to use policies vs. signers

| Policies | Signers |
|----------|---------|
| Enforce rules at request time | Grant scoped permissions to third parties |
| Prevent unauthorized actions | Delegate specific actions (e.g., limit orders) |
| Apply to all signers or specific signers | Each signer can have different policies |
| Examples: transfer limits, allowlists | Examples: server automation, delegated access |

### When to use intents vs. direct signing

| Intents | Direct signing |
|--------|-----------------|
| Multi-party approval needed | Single signer, immediate execution |
| Maker-checker workflows | Simple transactions |
| Async approval process | Real-time signing required |
| Proposal + authorization + execution | Sign and broadcast in one call |

---

## Workflow

### Typical task: Build a user wallet with transaction execution

1. **Set up authentication**
   - Initialize `PrivyProvider` with your app ID and config (React) or create a Privy client (server-side SDK).
   - Choose login methods: email, socials, passkeys, wallets, or connect to existing JWT auth.
   - Wait for `ready` state before consuming Privy state.

2. **Create or fetch user**
   - On login, Privy automatically creates a user object if new.
   - Fetch user via `usePrivy()` (client) or `GET /v1/users/{id}` (server).
   - Check `user.linkedAccounts` for wallets and auth methods.

3. **Create wallet**
   - Use `useCreateWallet()` (React) or `POST /v1/wallets` (REST API).
   - Set owner to user ID for user-owned wallet: `{owner: {user_id: user.id}}`.
   - Optionally attach policies to restrict actions.
   - Optionally add signers for delegated permissions.

4. **Define policies (if needed)**
   - Create policy via dashboard or `POST /v1/policies`.
   - Define rules with conditions (e.g., max transfer amount, recipient allowlist).
   - Attach policy to wallet at creation or update wallet with policy IDs.

5. **Execute transactions**
   - Use chain-specific RPC methods: `eth_sendTransaction` (Ethereum), `signAndSendTransaction` (Solana), etc.
   - Privy signs the transaction inside a secure enclave and broadcasts it.
   - Policy engine evaluates rules before signing.
   - Return transaction hash to user.

6. **Monitor and verify**
   - Subscribe to webhooks: `transaction.confirmed`, `transaction.failed`, `wallet.funds_deposited`.
   - Query transaction status via `GET /v1/transactions/{id}`.
   - Verify policy enforcement in transaction logs.

---

## Common gotchas

- **HTTPS required for embedded wallets**: Embedded wallets use WebCrypto API, which only works in secure contexts (https://). Localhost is treated as secure by browsers. http:// deployments will fail silently.

- **Policy defaults to DENY**: If a wallet has a policy and the RPC method is not in the policy's rules, the request is denied by default. Always include rules for all RPC methods the wallet will use.

- **Idempotency keys prevent duplicate transactions**: Use idempotency keys on sensitive operations. Same key + same request = cached response. Different key = new request.

- **Rate limits on REST API**: Privy rate limits API endpoints. Implement exponential backoff on 429 responses. Batch requests and cache results where possible.

- **User authentication required for client-side operations**: Client-side SDKs require the user to be authenticated. Check `ready` and `user` state before calling wallet methods.

- **Wallet creation is async**: Wallet creation takes time. Don't assume wallet exists immediately after calling `createWallet()`. Wait for the response or listen for `wallet.created` webhook.

- **Policy evaluation happens in secure enclave**: Policies are evaluated inside Privy's secure enclave before signing. Simulation errors (insufficient funds, contract revert) are returned before policy evaluation.

- **External wallets require connector setup**: To support external wallets (MetaMask, Phantom), configure connectors in dashboard or SDK config. Don't assume all wallets are embedded.

- **Authorization keys are P-256 public keys**: When creating server-controlled wallets, use P-256 public keys as authorization keys. Keep the private key secure on your server.

- **Linked accounts are immutable after creation**: Entity assignment (user or organization) cannot be changed after wallet creation. Plan wallet ownership carefully.

- **MFA required for delegated auth**: If using delegated login methods (email, socials), Privy recommends requiring MFA with passkeys or TOTP to protect account access.

- **Webhooks are async**: Webhook delivery is not guaranteed to be in order. Use event IDs to deduplicate and handle out-of-order events.

---

## Verification checklist

Before submitting work with Privy:

- [ ] **Authentication**: User is authenticated and `ready` state is true (client-side) or JWT is valid (server-side).
- [ ] **Wallet exists**: Wallet was created successfully and has an address on the correct chain.
- [ ] **Policies attached**: If policies are required, they are attached to the wallet and include rules for all RPC methods used.
- [ ] **Owners and signers configured**: Wallet owner and any signers are correctly set with appropriate permissions.
- [ ] **Transaction signed**: Transaction was signed by the correct owner/signer and policy was evaluated.
- [ ] **Broadcast confirmed**: Transaction was broadcast to the network and hash returned (not confirmation, just broadcast).
- [ ] **Webhooks subscribed**: If async monitoring needed, webhooks are configured and endpoint is receiving events.
- [ ] **Error handling**: Errors are caught and handled (policy violations, insufficient funds, network errors).
- [ ] **HTTPS deployed**: If using embedded wallets, deployment is on https:// (not http://).
- [ ] **Rate limits handled**: Exponential backoff implemented for 429 responses.
- [ ] **Idempotency keys used**: Sensitive operations use idempotency keys to prevent duplicates.
- [ ] **User data verified**: User object and linked accounts are as expected before proceeding.

---

## Resources

**Comprehensive page listing:** https://docs.privy.io/llms.txt

**Critical documentation pages:**
- [Key Concepts](https://docs.privy.io/basics/key-concepts) — Understand authentication, wallets, and controls
- [API Reference Introduction](https://docs.privy.io/api-reference/introduction) — REST API setup and rate limits
- [Wallet Creation](https://docs.privy.io/wallets/wallets/create/create-a-wallet) — Create wallets across all SDKs
- [Policies Overview](https://docs.privy.io/controls/policies/overview) — Define and enforce wallet rules
- [Webhooks Overview](https://docs.privy.io/api-reference/webhooks/overview) — Subscribe to events

---

> For additional documentation and navigation, see: https://docs.privy.io/llms.txt