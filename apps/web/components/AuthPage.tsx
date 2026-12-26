'use client';

import type { ReactNode } from 'react';
import { LanguageSwitch, Wordmark } from './ui';

/** `query` is kept when the language changes (e.g. the reset link's "?token=…"). */
export function AuthPage({ children, query }: { children: ReactNode; query?: string }) {
  return (
    <div className="auth-page">
      <header style={{ minWidth: 0 }}>
        <Wordmark />
        <LanguageSwitch query={query} />
      </header>
      <main className="narrow auth-card">{children}</main>
    </div>
  );
}
