'use client';

import { CLIENT_SESSION_EVENT } from '@/lib/client-session';
import { Fragment, useState, useEffect, type ReactNode } from 'react';
import { startPwa } from '@/lib/pwa';

/** Registers the service worker so "My visits" can be installed on a phone. */
export function ClientAppShell({ children }: { children: ReactNode }) {
  useEffect(() => startPwa(), []);
  // A cookie change in another tab invalidates every mounted client view, including visit details.
  const [session, setSession] = useState(0);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(CLIENT_SESSION_EVENT);
    channel.onmessage = () => setSession((n) => n + 1);
    const notify = () => channel.postMessage(null);
    window.addEventListener(CLIENT_SESSION_EVENT, notify);
    return () => {
      window.removeEventListener(CLIENT_SESSION_EVENT, notify);
      channel.close();
    };
  }, []);
  return <Fragment key={session}>{children}</Fragment>;
}
