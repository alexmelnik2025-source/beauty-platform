/**
 * Access levels (owner's decision 28.11.2026): Właściciel / Menedżer / Recepcja / Specjalista Pro /
 * Specjalista. What a person may not use is not shown at all — no menu item, no edit button; an
 * address opened directly quietly leads to their calendar. The server checks everything again.
 */

export type AccessLevel = 'owner' | 'manager' | 'reception' | 'specialist_pro' | 'specialist';

/** The sections a "Specjalista Pro" gets one by one (in this order in "Zespół"). */
export const SECTIONS = [
  'manageShop',
  'manageServices',
  'manageTeam',
  'viewReports',
  'manageSettings',
] as const;
export type Section = (typeof SECTIONS)[number];

/** The levels the owner or a manager chooses for a staff member. */
export const STAFF_LEVELS = ['reception', 'specialist_pro', 'specialist'] as const;
export type StaffLevel = (typeof STAFF_LEVELS)[number];

export interface AccessSession {
  role: string;
  permissions: Record<string, boolean>;
  me: { isPlatformAdmin: boolean };
}

/** Owners and managers may everything; a staff member what the server said. */
export function can(session: AccessSession, key: string): boolean {
  return session.role !== 'staff' || session.permissions[key] === true;
}

export const isManager = (session: AccessSession): boolean => session.role !== 'staff';

/**
 * Who may open each cabinet page (the part of the path after /app/). The longest matching
 * prefix decides; a page not listed here is open to every member.
 */
const PAGES: [string, (s: AccessSession) => boolean][] = [
  ['clients', (s) => can(s, 'frontDesk')],
  ['services', (s) => can(s, 'manageServices')],
  ['happy-hours', (s) => can(s, 'manageSettings')],
  ['shop/integrations', isManager],
  // Task «Mój sklep» (28.11): the stock and the shop's settings left "Usługi" for the shop.
  ['shop/settings', (s) => can(s, 'manageShop')],
  // The orders to hand over: whoever runs the shop or the front desk (the server shows each
  // person only the visits they may see).
  ['shop/orders', (s) => can(s, 'manageShop') || can(s, 'frontDesk')],
  ['shop', (s) => can(s, 'manageShop')],
  ['loyalty', (s) => can(s, 'manageSettings')],
  ['waitlist', isManager],
  ['cancellation-guard', (s) => can(s, 'manageSettings')],
  ['team', (s) => can(s, 'manageTeam')],
  // A specialist's own hours (reception has no calendar of its own).
  ['schedule', (s) => s.role === 'staff' && s.permissions.frontDesk !== true],
  ['reports', (s) => can(s, 'viewReports') || s.permissions.viewOwnEarnings === true],
  // AU-C10: a specialist's own month; whoever sees «Raporty» picks any specialist.
  ['statement', (s) => can(s, 'viewReports') || s.permissions.viewOwnEarnings === true],
  ['settings', (s) => can(s, 'manageSettings')],
  ['online-booking', (s) => can(s, 'manageSettings')],
  ['history', (s) => s.role === 'owner'],
  ['admin', (s) => s.me.isPlatformAdmin],
];

/** Whether the person may open the cabinet page at `path` (e.g. "/pl/app/settings"). */
export function mayOpen(session: AccessSession, path: string): boolean {
  const rest = /\/app\/(.*)$/.exec(path)?.[1]?.replace(/\/$/, '') ?? '';
  const match = PAGES.filter(([page]) => rest === page || rest.startsWith(`${page}/`)).sort(
    (a, b) => b[0].length - a[0].length,
  )[0];
  return match ? match[1](session) : true;
}
