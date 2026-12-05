// Read-only view of a Bloxchain account. Bloxchain views are permissioned: reads go out "as" a wallet
// that holds a role (the owner by default), via the SDK's `readAs`.
import type { Address, Hex } from "viem";
import type { ReadClient } from "./constants.ts";
import { GuardController } from "@bloxchain/sdk";
import { CHAIN } from "./constants.ts";

export interface RolePermission {
  selector: Hex;
  bitmap: number;
  handlerFor: Hex[];
}

export class BloxReader {
  readonly guard: GuardController;
  constructor(
    readonly client: ReadClient,
    readonly gov: Address,
    readonly readAs: Address,
  ) {
    this.guard = new GuardController(client as any, undefined, gov, CHAIN, readAs);
  }
  owner = () => this.guard.owner();
  broadcasters = () => this.guard.getBroadcasters();
  recovery = () => this.guard.getRecovery();
  timeLockSec = () => this.guard.getTimeLockPeriodSec();
  protocolVersion = () => this.guard.protocolVersion();
  supportedFunctions = () => this.guard.getSupportedFunctions(this.readAs);
  supportedRoles = () => this.guard.getSupportedRoles(this.readAs);
  signerNonce = (signer: Address) => this.guard.getSignerNonce(signer, this.readAs);
  pending = () => this.guard.getPendingTransactions(this.readAs);
  transaction = (txId: bigint) => this.guard.getTransaction(txId, this.readAs);
  whitelist = (selector: Hex) => this.guard.getFunctionWhitelistTargets(selector, this.readAs);
  walletRoles = (wallet: Address) => this.guard.getWalletRoles(wallet, this.readAs);
  roleWallets = (role: Hex) => this.guard.getAuthorizedWallets(role, this.readAs);

  async functionSchema(selector: Hex) {
    const s: any = await this.guard.getFunctionSchema(selector, this.readAs);
    return {
      operationType: s.operationType as Hex,
      operationName: s.operationName as string,
      supportedActionsBitmap: Number(s.supportedActionsBitmap),
      handlerForSelectors: (s.handlerForSelectors ?? []) as Hex[],
      enforceHandlerRelations: Boolean(s.enforceHandlerRelations),
      isProtected: Boolean(s.isProtected),
      isGrantRevocable: Boolean(s.isGrantRevocable),
    };
  }
  async rolePermissions(role: Hex): Promise<RolePermission[]> {
    const perms: any[] = await this.guard.getActiveRolePermissions(role, this.readAs);
    return perms.map((p) => ({
      selector: p.functionSelector as Hex,
      bitmap: Number(p.grantedActionsBitmap),
      handlerFor: (p.handlerForSelectors ?? []) as Hex[],
    }));
  }
}
