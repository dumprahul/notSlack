// Where signing keys live. The service only ever asks a backend for a viem account by reference:
//   local:<NAME>  → SIGNER_KEY_<NAME> from the environment (dev / tests only)
//   privy:<id>    → Privy server wallet <id>, signed inside Privy's enclave (no key ever reaches this process)
import type { Address, Hex, LocalAccount } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { PrivyClient } from "@privy-io/node";
import { createViemAccount } from "@privy-io/node/viem";

export interface KeyBackend {
  /** Throws if the reference is unknown or not allowed. Accounts must sign raw digests (`sign({ hash })`). */
  account(ref: string): Promise<LocalAccount>;
}

export class LocalEnvBackend implements KeyBackend {
  constructor(private readonly env: Record<string, string | undefined> = process.env) {}
  async account(ref: string): Promise<LocalAccount> {
    const m = /^local:([A-Z0-9_]+)$/.exec(ref);
    if (!m) throw new Error(`local backend cannot sign for ${ref}`);
    const pk = this.env[`SIGNER_KEY_${m[1]}`];
    if (!pk) throw new Error(`no key for ${ref}`);
    return privateKeyToAccount(pk as Hex);
  }
}

export interface PrivyConfig {
  appId: string;
  appSecret: string;
  /**
   * Base64 PKCS8 P-256 authorization key(s). Needed only for wallets owned by a key / key quorum (production:
   * held in KMS). App-owned wallets (no owner) are authorised by the app secret alone.
   */
  authorizationKeys?: string[];
}

/** PRIVY_APP_ID / PRIVY_APP_SECRET (APP_PRIVY_APP_ID / APP_PRIVY_SECRET accepted too), PRIVY_AUTHORIZATION_KEY. */
export function privyConfigFromEnv(env: Record<string, string | undefined> = process.env): PrivyConfig | undefined {
  const appId = env.PRIVY_APP_ID ?? env.APP_PRIVY_APP_ID;
  const appSecret = env.PRIVY_APP_SECRET ?? env.APP_PRIVY_SECRET;
  if (!appId || !appSecret) return undefined;
  const key = env.PRIVY_AUTHORIZATION_KEY?.replace(/^wallet-auth:/, "");
  return { appId, appSecret, authorizationKeys: key ? [key] : undefined };
}

export const PRIVY_REF = /^privy:([a-z0-9]{10,64})$/;

/**
 * Privy server wallets. `sign({ hash })` is Privy's raw secp256k1 sign (no EIP-191 prefix), which is what
 * Bloxchain's EIP-712 digests need; `signTransaction` lets a member send their own on-chain request.
 */
export class PrivyBackend implements KeyBackend {
  private readonly client?: PrivyClient;
  private readonly addresses = new Map<string, Address>();

  constructor(private readonly config?: PrivyConfig) {
    if (config) this.client = new PrivyClient({ appId: config.appId, appSecret: config.appSecret });
  }

  get privy(): PrivyClient {
    if (!this.client) throw new Error("Privy backend not configured: set PRIVY_APP_ID and PRIVY_APP_SECRET");
    return this.client;
  }

  async account(ref: string): Promise<LocalAccount> {
    if (!this.client) throw new Error(`Privy backend not configured (ref ${ref}); set PRIVY_APP_ID and PRIVY_APP_SECRET`);
    const m = PRIVY_REF.exec(ref);
    if (!m) throw new Error(`bad Privy signer ref ${ref}`);
    const walletId = m[1]!;
    let address = this.addresses.get(walletId);
    if (!address) {
      const w = await this.client.wallets().get(walletId);
      if (w.chain_type !== "ethereum") throw new Error(`Privy wallet ${walletId} is ${w.chain_type}, not ethereum`);
      address = w.address as Address;
      this.addresses.set(walletId, address);
    }
    const authorizationContext = this.config?.authorizationKeys ? { authorization_private_keys: this.config.authorizationKeys } : undefined;
    return createViemAccount(this.client, { walletId, address, authorizationContext }) as unknown as LocalAccount;
  }

  /** New app-owned Ethereum server wallet for a team member or agent. Returns its signer ref and address. */
  async createWallet(label?: string): Promise<{ ref: string; walletId: string; address: Address }> {
    const w = await this.privy.wallets().create({ chain_type: "ethereum", ...(label ? { display_name: label } : {}) } as any);
    this.addresses.set(w.id, w.address as Address);
    return { ref: `privy:${w.id}`, walletId: w.id, address: w.address as Address };
  }
}

export class RoutingBackend implements KeyBackend {
  constructor(private readonly routes: Record<string, KeyBackend>) {}
  account(ref: string) {
    const scheme = ref.split(":")[0];
    const b = this.routes[scheme];
    if (!b) throw new Error(`no key backend for scheme "${scheme}"`);
    return b.account(ref);
  }
}
