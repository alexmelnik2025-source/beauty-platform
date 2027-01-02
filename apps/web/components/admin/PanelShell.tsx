'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { LanguageMenu, Wordmark } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

/** On a narrow phone the tabs scroll: the open one is seen at once. */
const intoView = (tab: HTMLElement | null) =>
  tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

/** N94: the platform panel of an administrator who has no salon: its pages and nothing else. */
export function PanelShell({
  signOut,
  children,
}: {
  signOut: () => Promise<void>;
  children: ReactNode;
}) {
  const { t, locale } = useI18n();
  const pathname = usePathname() ?? '';
  return (
    <main className="main">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px 12px',
          padding: 16,
        }}
      >
        <Wordmark href={`/${locale}/app/admin/sellers`} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <LanguageMenu />
          <button type="button" className="link-btn" onClick={() => void signOut()}>
            {t.common.signOut}
          </button>
        </div>
      </div>
      <nav className="section-tabs" aria-label="VIBNI">
        {[
          ['sellers', t.sellerReview.title],
          ['reports', t.adminReports.title],
          ['outbox', t.more.admin],
        ].map(([page, label]) => {
          const href = `/${locale}/app/admin/${page}`;
          return (
            <Link
              key={page}
              href={href}
              ref={pathname === href ? intoView : undefined}
              aria-current={pathname === href ? 'page' : undefined}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      {children}
    </main>
  );
}
