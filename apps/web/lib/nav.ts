/**
 * The cabinet's menu (owner's decision 28.11.2026 12:06, «Mój salon / Mój sklep»): three everyday
 * pages on top, then two shelves. «Mój salon» — services, team, online booking, marketing, reports
 * and the salon's data; «Mój sklep» — products, stock and the shop's settings. A shelf item that
 * holds several pages (Marketing, Raporty…) shows them as tabs over the page. Only what the person
 * may open is listed (lib/access.ts); a shelf with nothing left is not shown at all.
 */
import { can, mayOpen, type AccessSession } from './access';
import type { Dict } from './i18n/pl';

export interface NavTab {
  href: string;
  label: string;
}

export interface NavItem {
  /** Where the menu item leads: its first page the person may open. */
  href: string;
  label: string;
  /** The item's pages; more than one are shown as tabs over each of them. */
  tabs: NavTab[];
  /** Shown in the phone's bottom bar (the rest is under "Więcej"). */
  bottom?: boolean;
  /**
   * Owner 30.11.2026: "Powiadomienia" is the profile's, not the salon's — on a computer it is the
   * bell next to the wordmark, not a row of the sidebar list.
   */
  sidebar?: false;
  badge?: boolean;
  shelf?: NavShelf;
}

export type NavShelf = 'salon' | 'shop';

export function navItems(t: Dict, locale: string, session: AccessSession): NavItem[] {
  const at = (path: string) => `/${locale}/app/${path}`;
  const n = t.nav;
  const item = (
    label: string,
    tabs: [string, string][],
    extra: Partial<NavItem> = {},
  ): NavItem | null => {
    const open = tabs
      .map(([path, tabLabel]) => ({ href: at(path), label: tabLabel }))
      .filter((tab) => mayOpen(session, tab.href));
    const [first] = open;
    return first ? { href: first.href, label, tabs: open, ...extra } : null;
  };
  const items = [
    item(n.calendar, [['calendar', n.calendar]], { bottom: true, shelf: 'salon' }),
    item(n.clients, [['clients', n.clients]], { bottom: true, shelf: 'salon' }),
    item(n.notifications, [['notifications', n.notifications]], {
      bottom: true,
      badge: true,
      sidebar: false,
    }),
    // A specialist's own hours; whoever manages the team sees everyone's in "Zespół".
    can(session, 'manageTeam')
      ? item(n.teamAndHours, [['team', n.teamAndHours]], { shelf: 'salon' })
      : item(t.more.schedule, [['schedule', t.more.schedule]], { shelf: 'salon' }),
    item(n.services, [['services', n.services]], { shelf: 'salon' }),
    item(
      n.onlineBooking,
      [
        ['online-booking', n.bookingSettings],
        ['cancellation-guard', n.guard],
      ],
      { shelf: 'salon' },
    ),
    item(
      n.marketing,
      [
        ['happy-hours', n.happyHours],
        ['vouchers', n.vouchers],
        ['loyalty', n.loyalty],
        ['waitlist', n.waitingList],
        ['reviews', n.reviews],
      ],
      { shelf: 'salon' },
    ),
    // AU-C10 (08.12.2026): «Moje rozliczenie» — a specialist's own month; for a specialist
    // without «Raporty» it is the item itself.
    item(
      mayOpen(session, at('reports')) ? t.reports.title : n.statement,
      [
        ['reports', t.reports.title],
        ['statement', n.statement],
        ['history', n.history],
      ],
      { shelf: 'salon' },
    ),
    item(n.salonData, [['settings', n.salonData]], { shelf: 'salon' }),
    ...shopPages(t).map(([path, label]) => item(label, [[path, label]], { shelf: 'shop' })),
    item(t.sellerReview.title, [['admin/sellers', t.sellerReview.title]]),
    item(t.adminReports.title, [['admin/reports', t.adminReports.title]]),
    item(t.more.admin, [['admin/outbox', t.more.admin]]),
  ];
  const visible = items.filter((i): i is NavItem => i !== null);
  // «Mój sklep»: the shop's pages are also tabs of each other.
  const shopTabs = visible
    .filter((i) => i.shelf === 'shop')
    .map((i) => ({ href: i.href, label: i.label }));
  return visible.map((i) => (i.shelf === 'shop' ? { ...i, tabs: shopTabs } : i));
}

/** «Mój sklep»: what clients see, the stock, the orders to hand over, the shop's settings. */
const shopPages = (t: Dict): [string, string][] => [
  ['shop', t.nav.products],
  // Fix 3 (owner 28.11.2026): the orders to hand over, from every visit.
  ['shop/orders', t.shopOrders.title],
  ['shop/settings', t.nav.shopSettings],
];

/** The menu item whose page is open (the longest matching page wins: "shop/orders" over "shop"). */
export function currentItem(items: NavItem[], pathname: string): NavItem | undefined {
  let best: { item: NavItem; length: number } | undefined;
  for (const item of items) {
    for (const tab of item.tabs) {
      const hit = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
      // The shop's items share their tabs: the item whose own page is open wins.
      const length = tab.href.length + (tab.href === item.href ? 0.5 : 0);
      if (hit && (!best || length > best.length)) best = { item, length };
    }
  }
  return best?.item;
}

/** The open tab of an item (longest matching page). */
export function currentTab(item: NavItem, pathname: string): NavTab | undefined {
  return item.tabs
    .filter((tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
}
