import type { NextConfig } from "next";

// main/.env holds APP_PRIVY_APP_ID / APP_PRIVY_SECRET (Next loads it before this file); only the app id goes to the browser.
const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_PRIVY_APP_ID: process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? process.env.APP_PRIVY_APP_ID ?? "",
  },
  // Server-only SDK: keep it out of the bundle.
  serverExternalPackages: ["@privy-io/node"],
  turbopack: {
    // The repo root has its own package-lock.json; pin this app as the root.
    root: __dirname,
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
