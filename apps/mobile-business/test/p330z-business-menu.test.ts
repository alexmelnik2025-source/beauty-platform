import { lookWords } from '../src/locales/lookWords';
import { expect, it } from 'vitest';
import { businessMenuAccess, businessMenuSections } from '../src/businessMenu';
import { DICTIONARIES } from '../src/i18n';

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps sales and order management separate for staff without a profile (%s)',
  (locale) => {
    const t = DICTIONARIES[locale];
    const menu = (permissions: Parameters<typeof businessMenuAccess>[1]) =>
      businessMenuSections(
        t,
        businessMenuAccess('staff', permissions),
        false,
        lookWords[locale],
      ).map((rows) => rows.map(({ id, label }) => ({ id, label })));
    const shared = [
      { id: 'reviews', label: t.reviews.open },
      { id: 'vouchers', label: t.vouchers.open },
    ];
    const orders = { id: 'orders', label: t.businessMenu.orders.title };
    expect(menu(null)).toEqual([[], shared, []]);
    expect(menu({ frontDesk: true })).toEqual([[], shared, [{ id: 'shop', label: t.shop.open }]]);
    expect(menu({ manageShop: true })).toEqual([[], shared, [orders]]);
    expect(menu({ frontDesk: true, manageShop: true })).toEqual([[], shared, [orders]]);
  },
);

it.each(['owner', 'manager', 'staff'] as const)(
  'keeps history and the salon waitlist restricted by role even with explicit grants (%s)',
  (role) => {
    const access = businessMenuAccess(role, {
      frontDesk: true,
      manageSettings: true,
      manageTeam: true,
      manageShop: true,
      viewReports: true,
    });
    const ids = businessMenuSections(DICTIONARIES.pl, access, true, lookWords.pl)
      .flat()
      .map(({ id }) => id);
    expect(ids.includes('history')).toBe(role === 'owner');
    // The salon's colour is the owner's; a specialist finds their own colours next to the profile.
    expect(ids.includes('brand')).toBe(role === 'owner');
    expect(ids.includes('look')).toBe(role !== 'staff');
    expect(ids.includes('waitlist')).toBe(role !== 'staff');
    expect(ids.includes('myWaitlist')).toBe(role === 'staff');
  },
);
