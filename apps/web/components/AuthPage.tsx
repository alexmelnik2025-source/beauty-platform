'use client';

import type { ReactNode } from 'react';
import { LanguageSwitch, Wordmark } from './ui';

/** `query` is kept when the language changes (e.g. the reset link's "?token=…"). */
export function AuthPage({
  children,
  query,
  onLanguage,
}: {
  children: ReactNode;
  query?: string;
  /** See `LanguageSwitch`. */
  onLanguage?: () => void;
}) {
  return (
    <div className="auth-page">
      <header style={{ minWidth: 0 }}>
        <Wordmark />
        <LanguageSwitch query={query} onLanguage={onLanguage} />
      </header>
      <main className="narrow auth-card">{children}</main>
    </div>
  );
}
