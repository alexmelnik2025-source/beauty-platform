import type { Dictionary } from './i18n';
import type { PermissionCatalog } from './api';

type Me = PermissionCatalog['me'];
type Grants = Partial<Me['permissions']>;

/** Match the cabinet's section permissions. Staff grants come from the organization's server response. */
export function businessMenuAccess(role: Me['role'], permissions?: Grants | null) {
  const manages = role === 'owner' || role === 'manager';
  const can = (key: keyof Grants) => manages || permissions?.[key] === true;
  const clients = can('frontDesk');
  const shop = can('manageShop');
  // The cabinet allows every salon member to open reviews and check vouchers.
  const member = manages || role === 'staff';
  return {
    /** A specialist's menu starts with their own work; owners and managers see the salon's. */
    specialist: role === 'staff',
    reviews: member,
    vouchers: member,
    sellVouchers: can('sellVouchers'),
    clients,
    team: can('manageTeam'),
    schedule: role === 'staff' && !clients,
    // The personal shortcut needs its own grant. Salon-wide analysis lives in reports.
    analysis: role === 'staff' && can('viewOwnEarnings'),
    services: can('manageServices'),
    settings: can('manageSettings'),
    /** The evening report; the owner also has to share it (the server checks). */
    dailyReport: can('viewReports'),
    reports: can('viewReports') || can('viewOwnEarnings'),
    history: role === 'owner',
    /** The colour clients see; only the owner decides on it. */
    brand: role === 'owner',
    shop,
    // A specialist without the shop tab sees the products of the salon and sells them.
    sell: role === 'staff' && !shop,
    orders: shop || clients,
    waitlist: manages,
    messages: manages,
  };
}

/** The shop accepts a whole reservation period of 1–90 days. */
export function reservationDaysValue(input: string): number | null {
  const days = Number(input);
  return /^\d{1,2}$/.test(input.trim()) && days >= 1 && days <= 90 ? days : null;
}

export function businessMenuSections(
  t: Dictionary,
  access: ReturnType<typeof businessMenuAccess>,
  hasProfile: boolean,
  look: { look: string; brand: string },
) {
  const sections = [
    [
      { id: 'team', label: t.businessMenu.teamAndHours, visible: access.team },
      { id: 'schedule', label: t.schedule.open, visible: hasProfile && access.schedule },
      { id: 'analysis', label: t.analysis.open, visible: hasProfile && access.analysis },
      { id: 'shop', label: t.shop.open, visible: access.sell && (hasProfile || access.clients) },
      { id: 'services', label: t.services.open, visible: access.services },
      { id: 'guard', label: t.guard.open, visible: access.settings },
      { id: 'history', label: t.history.open, visible: access.history },
      { id: 'brand', label: look.brand, visible: access.brand },
      // A specialist finds it below, next to their own profile.
      { id: 'look', label: look.look, visible: !access.specialist },
      { id: 'settings', label: t.navigation.settings, visible: access.settings },
    ],
    [
      { id: 'myClients', label: t.mySpace.myClients, visible: hasProfile && access.specialist },
      { id: 'myWaitlist', label: t.mySpace.myWaitlist, visible: hasProfile && access.specialist },
      { id: 'myLink', label: t.mySpace.myLink, visible: hasProfile && access.specialist },
      { id: 'messages', label: t.messages.open, visible: access.messages },
      { id: 'waitlist', label: t.waitlist.title, visible: access.waitlist },
      { id: 'reviews', label: t.reviews.open, visible: access.reviews },
      { id: 'happy', label: t.happyHours.open, visible: access.settings },
      { id: 'vouchers', label: t.vouchers.open, visible: access.vouchers },
      { id: 'loyalty', label: t.loyalty.open, visible: access.settings },
      { id: 'reports', label: t.reports.open, visible: access.reports },
      { id: 'orders', label: t.businessMenu.orders.title, visible: access.shop },
    ],
  ] as const;
  const visible = sections.map((rows) => rows.filter((row) => row.visible));
  if (!access.specialist) return visible;
  // The specialist's own work and clients first, then what the owner opened for them in the salon.
  const rows = visible.flat();
  return (['work', 'clients', 'salon'] as const).map((section) =>
    rows.filter((row) => specialistSection(row.id) === section),
  );
}

function specialistSection(id: string): 'work' | 'clients' | 'salon' {
  if (['schedule', 'analysis', 'reports'].includes(id)) return 'work';
  if (['myClients', 'myWaitlist', 'myLink', 'reviews', 'vouchers'].includes(id)) return 'clients';
  return 'salon';
}

/** The headings of `businessMenuSections`, in the same order. */
export function businessMenuTitles(t: Dictionary, specialist: boolean): string[] {
  return specialist
    ? [t.mySpace.work, t.mySpace.clients, t.mySpace.salon]
    : [t.appTitle, t.businessMenu.clientsAndSales];
}
