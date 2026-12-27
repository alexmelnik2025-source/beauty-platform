import { expect, test } from '@jest/globals';
import { businessMenuAccess, businessMenuSections } from '../src/businessMenu';
import { pl } from '../src/locales/pl';

test.each(['owner', 'manager', 'staff'] as const)(
  '%s keeps permitted sections without tab duplicates',
  (role) => {
    const rows = businessMenuSections(pl, businessMenuAccess(role), true).flat();
    const ids = rows.map((row) => row.id);
    const management = [
      'team',
      'services',
      'guard',
      ...(role === 'owner' ? ['history'] : []),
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
      role === 'staff' ? ['schedule', 'shop', 'reviews', 'vouchers'] : management,
    );
    expect(new Set(rows.map((row) => row.label)).size).toBe(rows.length);
    if (role !== 'staff') expect(rows[0]?.label).toBe(pl.businessMenu.teamAndHours);
  },
);

test('front desk uses its orders tab, while a shop manager keeps the orders shortcut', () => {
  const rows = (manageShop: boolean) =>
    businessMenuSections(pl, businessMenuAccess('staff', { frontDesk: true, manageShop }), true)
      .flat()
      .map((row) => row.id);
  expect(rows(false)).not.toContain('orders');
  expect(rows(true)).toContain('orders');
});

test('filters reviews and vouchers independently of the other sections', () => {
  const access = businessMenuAccess('owner');
  for (const id of ['reviews', 'vouchers'] as const) {
    const ids = businessMenuSections(pl, { ...access, [id]: false }, true)
      .flat()
      .map((row) => row.id);
    expect(ids).not.toContain(id);
    expect(ids).toContain(id === 'reviews' ? 'vouchers' : 'reviews');
  }
});
