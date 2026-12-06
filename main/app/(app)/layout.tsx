import { AppSidebar } from "../components/app/AppSidebar";
import { AuthGate } from "../components/app/AuthGate";
import { Providers } from "../lib/privy-provider";
import { PortalProvider } from "../lib/portal";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Providers>
      <AuthGate>
        <PortalProvider>
          <div className="flex min-h-screen bg-paper">
            <AppSidebar />
            <div className="flex min-w-0 flex-1 flex-col">{children}</div>
          </div>
        </PortalProvider>
      </AuthGate>
    </Providers>
  );
}
