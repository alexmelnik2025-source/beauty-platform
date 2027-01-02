'use client';

import { usePathname } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { PanelShell } from '@/components/admin/PanelShell';
import { SessionProvider, usePanelOnly } from '@/components/Session';
import { startPwa } from '@/lib/pwa';

export function CabinetLayout({ children }: { children: ReactNode }) {
  const onboarding = (usePathname() ?? '').endsWith('/app/onboarding');
  useEffect(() => startPwa(), []);
  return <SessionProvider>{onboarding ? children : <Shell>{children}</Shell>}</SessionProvider>;
}

/** The cabinet, or the platform panel alone for an administrator without a salon. */
function Shell({ children }: { children: ReactNode }) {
  const signOut = usePanelOnly();
  return signOut ? (
    <PanelShell signOut={signOut}>{children}</PanelShell>
  ) : (
    <AppShell>{children}</AppShell>
  );
}
