import { lookWords } from '../src/locales/lookWords';
import { expect, test } from '@jest/globals';
import { businessMenuAccess, businessMenuSections, businessMenuTitles } from '../src/businessMenu';
import { pl } from '../src/locales/pl';

test.each(['owner', 'manager', 'staff'] as const)(
  '%s keeps permitted sections without tab duplicates',
  (role) => {
    const rows = businessMenuSections(pl, businessMenuAccess(role), true, lookWords.pl).flat();
    const ids = rows.map((row) => row.id);
    const management = [
      'team',
      'services',
      'guard',
      ...(role === 'owner' ? ['history', 'brand'] : []),
      'look',
      'settings',
      'messages',
      'waitlist',
      'reviews',
      'happy',
      'vouchers',
      'loyalty',
      'reports',
      'orders',
    ];
    expect(ids).toEqual(
      role === 'staff'
        ? ['schedule', 'myClients', 'myWaitlist', 'myLink', 'reviews', 'vouchers', 'shop']
        : management,
    );
    expect(new Set(rows.map((row) => row.label)).size).toBe(rows.length);
    if (role !== 'staff') expect(rows[0]?.label).toBe(pl.businessMenu.teamAndHours);
  },
);

test('a specialist sees work, clients, then whatever the owner opened in the salon', () => {
  const sections = (permissions: Parameters<typeof businessMenuAccess>[1], hasProfile = true) =>
    businessMenuSections(
      pl,
      businessMenuAccess('staff', permissions),
      hasProfile,
      lookWords.pl,
    ).map((rows) => rows.map((row) => row.id));
  expect(businessMenuTitles(pl, true)).toEqual(['Praca', 'Klienci', 'Salon']);
  expect(sections({})).toEqual([
    ['schedule'],
    ['myClients', 'myWaitlist', 'myLink', 'reviews', 'vouchers'],
    ['shop'],
  ]);
  expect(
    sections({
      viewOwnEarnings: true,
      manageTeam: true,
      manageServices: true,
      manageSettings: true,
      manageShop: true,
    }),
  ).toEqual([
    ['schedule', 'analysis', 'reports'],
    ['myClients', 'myWaitlist', 'myLink', 'reviews', 'vouchers'],
    ['team', 'services', 'guard', 'settings', 'happy', 'loyalty', 'orders'],
  ]);
  // Without a profile in the salon there is nothing of one's own to open.
  expect(sections({}, false)).toEqual([[], ['reviews', 'vouchers'], []]);
});

test('front desk uses its orders tab, while a shop manager keeps the orders shortcut', () => {
  const rows = (manageShop: boolean) =>
    businessMenuSections(
      pl,
      businessMenuAccess('staff', { frontDesk: true, manageShop }),
      true,
      lookWords.pl,
    )
      .flat()
      .map((row) => row.id);
  expect(rows(false)).not.toContain('orders');
  expect(rows(true)).toContain('orders');
});

test('filters reviews and vouchers independently of the other sections', () => {
  const access = businessMenuAccess('owner');
  for (const id of ['reviews', 'vouchers'] as const) {
    const ids = businessMenuSections(pl, { ...access, [id]: false }, true, lookWords.pl)
      .flat()
      .map((row) => row.id);
    expect(ids).not.toContain(id);
    expect(ids).toContain(id === 'reviews' ? 'vouchers' : 'reviews');
  }
});
