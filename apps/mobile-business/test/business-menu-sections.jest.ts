import { expect, test } from '@jest/globals';
import { businessMenuAccess, businessMenuSections } from '../src/businessMenu';
import { pl } from '../src/locales/pl';

test.each(['owner', 'manager', 'staff'] as const)(
  '%s keeps permitted sections without tab duplicates',
  (role) => {
    const ids = businessMenuSections(pl, businessMenuAccess(role), true)
      .flat()
      .map((row) => row.id);
    for (const id of ['calendar', 'clients', 'products', 'link']) expect(ids).not.toContain(id);
    expect(ids.includes('schedule')).toBe(role === 'staff');
    expect(ids.includes('orders')).toBe(role !== 'staff');
    expect(ids.includes('history')).toBe(role === 'owner');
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
