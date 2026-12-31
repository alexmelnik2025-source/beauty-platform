'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { mayOpen, type AccessSession } from '@/lib/access';
import { currentItem, currentTab, navItems, type NavItem } from '@/lib/nav';
import { useI18n, type Locale } from '@/lib/i18n';
import type { Dict } from '@/lib/i18n/pl';
import type { UnreadCount } from '@/lib/types';
import { InstallApp } from './InstallApp';
import { useSession } from './Session';
import { LanguageMenu, Wordmark } from './ui';

/** The cabinet's menu by access level — kept here for the pages that import it ("Więcej"). */
export function menuItems(t: Dict, locale: Locale, session: AccessSession): NavItem[] {
  return navItems(t, locale, session);
}

/**
 * Task «Mój salon / Mój sklep» (owner 28.11.2026): the pages of one menu item (Marketing: promotions,
 * vouchers, loyalty, waiting list, reviews…) as tabs over the open page. One page — no tabs.
 */
export function SectionTabs({ item, pathname }: { item: NavItem | undefined; pathname: string }) {
  const { t } = useI18n();
  const nav = useRef<HTMLElement>(null);
  const open = item && currentTab(item, pathname);
  // The tabs scroll sideways on a phone: the open one is brought into view ("Opinie" is the fifth).
  useEffect(() => {
    const tabs = nav.current;
    const tab = tabs?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!tabs || !tab) return;
    const row = tabs.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    if (box.right > row.right) tabs.scrollLeft += box.right - row.right + 16;
    else if (box.left < row.left) tabs.scrollLeft -= row.left - box.left + 16;
  }, [open?.href]);
  if (!item || item.tabs.length < 2) return null;
  return (
    <nav
      ref={nav}
      className="section-tabs"
      aria-label={item.shelf === 'shop' ? t.navGroups.shop : item.label}
    >
      {item.tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.href === open?.href ? 'page' : undefined}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

/** Unread notifications, checked every 30 s like the calendar. */
function useUnread(userId: string, organizationId: string, locationId: string): number {
  const [count, setCount] = useState<{ locationId: string; unread: number }>();
  useEffect(() => {
    let revision = 0;
    let previous: number | undefined;
    const check = () => {
      const request = ++revision;
      void api<UnreadCount>('/v1/me/notifications/unread-count', {
        query: { organizationId, locationId },
      })
        .then((r) => {
          if (request !== revision) return;
          if (previous !== undefined && previous !== r.unread)
            window.dispatchEvent(new Event('notifications-changed'));
          previous = r.unread;
          setCount({ locationId, unread: r.unread });
        })
        .catch(() => undefined);
    };
    const read = (salon: string) => {
      if (salon !== locationId) return;
      window.dispatchEvent(new Event('notifications-refresh'));
      previous = 0;
      setCount({ locationId, unread: 0 });
      check();
    };
    const channel =
      typeof BroadcastChannel === 'undefined'
        ? null
        : new BroadcastChannel('notifications-read:' + userId);
    if (channel) channel.onmessage = (event) => read(event.data);
    const broadcast = (event: Event) => {
      // The user may have switched salons while the POST was in flight.
      const salon = (event as CustomEvent<string>).detail;
      read(salon);
      channel?.postMessage(salon);
    };
    check();
    const timer = window.setInterval(check, 30_000);
    window.addEventListener('notifications-read', broadcast);
    return () => {
      ++revision;
      channel?.close();
      window.clearInterval(timer);
      window.removeEventListener('notifications-read', broadcast);
    };
  }, [userId, organizationId, locationId]);
  return count?.locationId === locationId ? count.unread : 0;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const pathname = usePathname() ?? '';
  const session = useSession();
  const router = useRouter();
  const unread = useUnread(session.me.user.id, session.orgId, session.location.id);
  const items = menuItems(t, locale, session);
  // A page the person may not use, opened by its address: quietly to their calendar.
  const allowed = mayOpen(session, pathname);
  useEffect(() => {
    if (!allowed) router.replace(`/${locale}/app/calendar`);
  }, [allowed, locale, router]);
  const bottom: (NavItem | { href: string; label: string; badge?: undefined })[] = [
    ...items.filter((i) => i.bottom),
    { href: `/${locale}/app/more`, label: t.more.title },
  ];
  const open = currentItem(items, pathname);
  const listed = items.filter((i) => i.sidebar !== false);
  const notifications = items.find((i) => i.sidebar === false);
  const current = (item: NavItem) => (item === open ? 'page' : undefined);
  const badge = (item: { badge?: boolean }, phone = false) =>
    item.badge && unread > 0 ? (
      <span
        className="badge"
        style={phone ? { right: 0, height: 'auto', minHeight: 18, lineHeight: 1.2 } : undefined}
        aria-label={`${unread}`}
      >
        {unread > 99 ? '99+' : unread}
      </span>
    ) : null;

  return (
    <div className="shell">
      <aside className="sidebar">
        {/* Task Q6: the language is a compact "PL ▾" in the header, not a row at the very bottom. */}
        <div className="sidebar-head">
          <Wordmark href={`/${locale}/app/calendar`} />
          {/* Owner 30.11.2026: notifications belong to the profile — a bell beside the wordmark. */}
          <div className="sidebar-tools">
            {notifications ? (
              <Link
                className="bell"
                href={notifications.href}
                aria-current={current(notifications)}
                aria-label={unread > 0 ? `${notifications.label}: ${unread}` : notifications.label}
                title={notifications.label}
                data-testid="sidebar-bell"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
                {badge(notifications)}
              </Link>
            ) : null}
            <LanguageMenu />
          </div>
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
          {listed.map((item, i) => (
            <Fragment key={item.href}>
              {item.shelf && item.shelf !== listed[i - 1]?.shelf ? (
                <span className="menu-group" data-testid={`menu-group-${item.shelf}`}>
                  {t.navGroups[item.shelf]}
                </span>
              ) : null}
              <Link href={item.href} aria-current={current(item)}>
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
      <main className="main">
        {allowed ? (
          <>
            <SectionTabs item={open} pathname={pathname} />
            {children}
          </>
        ) : null}
      </main>
      <nav className="bottom-nav" style={{ gridTemplateColumns: `repeat(${bottom.length}, 1fr)` }}>
        {bottom.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            style={{ gridTemplateRows: 'minmax(max(20px, 0.82rem + 2px), 1fr) auto 1fr' }}
            aria-current={
              // "Więcej" stays marked on the pages listed under it (Usługi, Marketing, Magazyn…).
              ('tabs' in item ? item === open : pathname.startsWith(item.href) || !open?.bottom)
                ? 'page'
                : undefined
            }
          >
            <span style={{ gridRow: 2, minWidth: 0, maxWidth: '100%', lineHeight: 1.15 }}>
              <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {item.label}
              </span>
              {badge(item, true)}
            </span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
