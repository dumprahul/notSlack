// Where signing keys live. The service only ever asks a backend for a viem account by reference:
//   local:<NAME>  → SIGNER_KEY_<NAME> from the environment (dev / tests only)
//   privy:<id>    → Privy server wallet (P5 follow-up: needs a Privy app + authorization key in KMS)
import type { Hex, LocalAccount } from "viem";
import { privateKeyToAccount } from "viem/accounts";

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

/** Placeholder until the Privy app exists. Kept so `privy:` refs fail loudly instead of falling back. */
export class PrivyBackend implements KeyBackend {
  async account(ref: string): Promise<LocalAccount> {
    throw new Error(`Privy backend not configured (ref ${ref}); set up the Privy app and authorization keys`);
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
