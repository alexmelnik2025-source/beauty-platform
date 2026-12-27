import type { Dictionary } from './i18n';
import type { PermissionCatalog } from './api';

type Me = PermissionCatalog['me'];
type Grants = Partial<Me['permissions']>;

/** Match the cabinet's section permissions. Staff grants come from the organization's server response. */
export function businessMenuAccess(role: Me['role'], permissions: Grants = {}) {
  const manages = role === 'owner' || role === 'manager';
  const can = (key: keyof Grants) => manages || permissions[key] === true;
  // The cabinet allows every salon member to open reviews and check vouchers.
  const member = manages || role === 'staff';
  return {
    reviews: member,
    vouchers: member,
    clients: can('frontDesk'),
    team: can('manageTeam'),
    schedule: role === 'staff' && !permissions.frontDesk,
    // «Мой анализ»: off until the owner switches it on for the specialist (owner 26.12.2026). The
    // server's gate is `mayViewAnalysis`; owners open it from the team in the reports.
    analysis: role === 'staff' && permissions.viewOwnEarnings === true,
    services: can('manageServices'),
    settings: can('manageSettings'),
    reports: can('viewReports') || can('viewOwnEarnings'),
    history: role === 'owner',
    shop: can('manageShop'),
    orders: can('manageShop') || can('frontDesk'),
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
) {
  const sections = [
    [
      { id: 'team', label: t.businessMenu.teamAndHours, visible: access.team },
      { id: 'schedule', label: t.schedule.open, visible: hasProfile && access.schedule },
      { id: 'analysis', label: t.analysis.open, visible: hasProfile && access.analysis },
      { id: 'services', label: t.services.open, visible: access.services },
      { id: 'guard', label: t.guard.open, visible: access.settings },
      { id: 'history', label: t.history.open, visible: access.history },
      { id: 'settings', label: t.navigation.settings, visible: access.settings },
    ],
    [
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
  return sections.map((rows) => rows.filter((row) => row.visible));
}
