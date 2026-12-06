// Server-only: verify the Privy access token and look up who the user is (email + embedded wallet).
import { PrivyClient } from "@privy-io/node";

let client: PrivyClient | undefined;
function privy() {
  const appId = process.env.APP_PRIVY_APP_ID ?? process.env.PRIVY_APP_ID;
  const appSecret = process.env.APP_PRIVY_SECRET ?? process.env.PRIVY_APP_SECRET;
  if (!appId || !appSecret) throw new Error("APP_PRIVY_APP_ID / APP_PRIVY_SECRET missing in main/.env");
  client ??= new PrivyClient({ appId, appSecret });
  return client;
}

export interface PortalUser {
  userId: string;
  email?: string;
  wallet?: { id: string; address: string };
}

const cache = new Map<string, { at: number; user: PortalUser }>();

/** The verified user behind a Bearer access token, or undefined. Profile cached 60s per user. */
export async function userFromToken(token: string): Promise<PortalUser | undefined> {
  let userId: string;
  try {
    userId = (await privy().utils().auth().verifyAccessToken(token)).user_id;
  } catch {
    return undefined;
  }
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < 60_000 && hit.user.wallet) return hit.user;
  const u = await privy().users()._get(userId);
  let email: string | undefined;
  let wallet: PortalUser["wallet"];
  for (const a of u.linked_accounts as unknown as Array<Record<string, unknown>>) {
    if (a.type === "email" && typeof a.address === "string") email ??= a.address.toLowerCase();
    if (a.type === "google_oauth" && typeof a.email === "string") email ??= a.email.toLowerCase();
    if (a.type === "wallet" && a.wallet_client_type === "privy" && a.chain_type === "ethereum" && typeof a.id === "string" && typeof a.address === "string")
      wallet ??= { id: a.id, address: a.address };
  }
  const user = { userId, email, wallet };
  cache.set(userId, { at: Date.now(), user });
  return user;
}
