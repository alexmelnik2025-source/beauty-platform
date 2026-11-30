'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { can, mayOpen, type AccessSession } from '@/lib/access';
import { useI18n, type Locale } from '@/lib/i18n';
import type { Dict } from '@/lib/i18n/pl';
import type { UnreadCount } from '@/lib/types';
import { InstallApp } from './InstallApp';
import { useSession } from './Session';
import { LanguageMenu, Wordmark } from './ui';

interface MenuItem {
  href: string;
  label: string;
  /** Shown in the phone's bottom bar (the rest is under "More"). */
  bottom?: boolean;
  badge?: boolean;
  /** Task Q6: the computer's sidebar shows the items in small groups under a quiet caption. */
  group?: MenuGroup;
}

type MenuGroup = 'offer' | 'bookings' | 'salon';

/**
 * Sections by access level (owner's decision 28.11.2026): only what the person may use is listed —
 * the same rule that sends a directly opened address back to the calendar (lib/access.ts).
 */
export function menuItems(t: Dict, locale: Locale, session: AccessSession): MenuItem[] {
  const at = (path: string) => `/${locale}/app/${path}`;
  const items: MenuItem[] = [
    { href: at('calendar'), label: t.nav.calendar, bottom: true },
    { href: at('clients'), label: t.nav.clients, bottom: true },
    { href: at('notifications'), label: t.nav.notifications, bottom: true, badge: true },
    { href: at('services'), label: t.nav.services, group: 'offer' },
    { href: at('happy-hours'), label: t.nav.happyHours, group: 'offer' },
    { href: at('vouchers'), label: t.nav.vouchers, group: 'offer' },
    { href: at('shop'), label: t.nav.shop, group: 'offer' },
    { href: at('loyalty'), label: t.nav.loyalty, group: 'offer' },
    { href: at('waitlist'), label: t.nav.waitingList, group: 'bookings' },
    { href: at('cancellation-guard'), label: t.nav.guard, group: 'bookings' },
    { href: at('reviews'), label: t.nav.reviews, group: 'bookings' },
    { href: at('team'), label: t.nav.team, group: 'salon' },
    // A specialist's own hours; whoever manages the team sees them in "Zespół".
    ...(can(session, 'manageTeam')
      ? []
      : [{ href: at('schedule'), label: t.more.schedule, group: 'salon' as const }]),
    { href: at('reports'), label: t.reports.title, group: 'salon' },
    { href: at('settings'), label: t.nav.settings, group: 'salon' },
    { href: at('history'), label: t.nav.history, group: 'salon' },
    { href: at('admin/outbox'), label: t.more.admin, group: 'salon' },
  ];
  return items.filter((item) => mayOpen(session, item.href));
}

/** Unread notifications, checked every 30 s like the calendar. */
function useUnread(): number {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const check = () =>
      void api<UnreadCount>('/v1/me/notifications/unread-count')
        .then((r) => setUnread(r.unread))
        .catch(() => undefined);
    check();
    const timer = window.setInterval(check, 30_000);
    window.addEventListener('notifications-read', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('notifications-read', check);
    };
  }, []);
  return unread;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const pathname = usePathname() ?? '';
  const session = useSession();
  const router = useRouter();
  const unread = useUnread();
  const items = menuItems(t, locale, session);
  // A page the person may not use, opened by its address: quietly to their calendar.
  const allowed = mayOpen(session, pathname);
  useEffect(() => {
    if (!allowed) router.replace(`/${locale}/app/calendar`);
  }, [allowed, locale, router]);
  const bottom = [
    ...items.filter((i) => i.bottom),
    { href: `/${locale}/app/more`, label: t.more.title },
  ];
  const current = (href: string) => (pathname.startsWith(href) ? 'page' : undefined);
  const badge = (item: MenuItem) =>
    item.badge && unread > 0 ? (
      <span className="badge" aria-label={`${unread}`}>
        {unread > 99 ? '99+' : unread}
      </span>
    ) : null;

  return (
    <div className="shell">
      <aside className="sidebar">
        {/* Task Q6: the language is a compact "PL ▾" in the header, not a row at the very bottom. */}
        <div className="sidebar-head">
          <Wordmark href={`/${locale}/app/calendar`} />
          <LanguageMenu />
        </div>
        {session.locations.length > 1 ? (
          <label className="field">
            <span className="visually-hidden">{t.settings.salon}</span>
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
        ) : (
          <div className="small">
            <strong>{session.location.name}</strong>
            <div className="muted">{session.location.city}</div>
          </div>
        )}
        <nav className="menu">
          {items.map((item, i) => (
            <Fragment key={item.href}>
              {item.group && item.group !== items[i - 1]?.group ? (
                <span className="menu-group" data-testid={`menu-group-${item.group}`}>
                  {t.navGroups[item.group]}
                </span>
              ) : null}
              <Link href={item.href} aria-current={current(item.href)}>
                <span style={{ flex: 1 }}>{item.label}</span>
                {badge(item)}
              </Link>
            </Fragment>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="muted">{session.me.user.name}</span>
          <InstallApp compact />
          <button type="button" className="link-btn" onClick={() => void session.signOut()}>
            {t.common.signOut}
          </button>
        </div>
      </aside>
      <main className="main">{allowed ? children : null}</main>
      <nav className="bottom-nav" style={{ gridTemplateColumns: `repeat(${bottom.length}, 1fr)` }}>
        {bottom.map((item) => (
          <Link key={item.href} href={item.href} aria-current={current(item.href)}>
            <span>
              {item.label} {badge(item)}
            </span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
