"use client";

import { PrivyProvider } from "@privy-io/react-auth";
import { baseSepolia } from "viem/chains";

/**
 * Privy login for the portal: email or Google, and an Ethereum embedded wallet for every user. The owner's
 * embedded wallet is the business owner key; the backend has Privy sign with it, authorised by the user's token.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  if (!appId) {
    return (
      <div className="grid min-h-screen place-items-center bg-paper p-6 text-center text-[14px] text-ink-muted">
        Privy isn&apos;t configured: set APP_PRIVY_APP_ID in main/.env and restart the dev server.
      </div>
    );
  }
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ["email", "google"],
        appearance: { theme: "light", accentColor: "#4f46ff", landingHeader: "Sign in to notSlack" },
        embeddedWallets: { ethereum: { createOnLogin: "all-users" } },
        defaultChain: baseSepolia,
        supportedChains: [baseSepolia],
      }}
    >
      {children}
    </PrivyProvider>
  );
}
