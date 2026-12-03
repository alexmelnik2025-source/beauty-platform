import type { PermissionCatalog } from './api';

type Me = PermissionCatalog['me'];
type Grants = Partial<Me['permissions']>;

/** Match the cabinet's section permissions. Staff grants come from the organization's server response. */
export function businessMenuAccess(role: Me['role'], permissions: Grants = {}) {
  const manages = role === 'owner' || role === 'manager';
  const can = (key: keyof Grants) => manages || permissions[key] === true;
  return {
    clients: can('frontDesk'),
    team: can('manageTeam'),
    schedule: role === 'staff' && !permissions.frontDesk,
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
