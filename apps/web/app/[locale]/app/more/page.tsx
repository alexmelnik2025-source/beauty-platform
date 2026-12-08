'use client';

import Link from 'next/link';
import { InstallApp } from '@/components/InstallApp';
import { PushToggle } from '@/components/PushToggle';
import { useSession } from '@/components/Session';
import { LanguageMenu } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { menuItems } from '@/components/AppShell';
import type { NavShelf } from '@/lib/nav';

const SHELVES: (NavShelf | null)[] = ['salon', 'shop', null];

/** Phone menu: everything that does not fit in the bottom bar. */
export default function MorePage() {
  const { t, locale } = useI18n();
  const session = useSession();
  const items = menuItems(t, locale, session).filter((i) => !i.bottom);
  return (
    <>
      <div className="page-head">
        <h1>{t.more.title}</h1>
        {/* Task Q6: on a phone the language is a compact "PL ▾" in this page's header. */}
        <LanguageMenu />
      </div>
      <div className="page">
        <div className="small">
          <strong>{session.location.name}</strong>
          <div className="muted">{session.me.user.name}</div>
        </div>
        {session.locations.length > 1 ? (
          <label className="field">
            <span>{t.settings.salon}</span>
            <select
              value={session.location.id}
              onChange={(e) => session.setLocationId(e.target.value)}
            >
              {session.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {/* Task «Mój salon / Mój sklep» (owner 28.11.2026): the same two shelves as on a computer. */}
        {SHELVES.map((shelf) => {
          const shelfItems = items.filter((i) => (i.shelf ?? null) === shelf);
          if (!shelfItems.length) return null;
          return (
            <section key={shelf ?? 'other'} aria-label={shelf ? t.navGroups[shelf] : undefined}>
              {shelf ? <h2 className="more-shelf">{t.navGroups[shelf]}</h2> : null}
              <ul className="list more-list">
                {shelfItems.map((i) => (
                  <li key={i.href}>
                    <Link className="list-row" href={i.href}>
                      <span className="grow">{i.label}</span>
                      <span className="more-chevron" aria-hidden="true">
                        ›
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        <InstallApp />
        <PushToggle />
        <button type="button" className="btn btn--quiet" onClick={() => void session.signOut()}>
          {t.common.signOut}
        </button>
      </div>
    </>
  );
}
