import { lookWords } from '../src/locales/lookWords';
import { expect, it } from 'vitest';
import * as menu from '../src/businessMenu';
import { pl } from '../src/locales/pl';

function sections(
  role: Parameters<typeof menu.businessMenuAccess>[0],
  grants: Parameters<typeof menu.businessMenuAccess>[1],
  hasProfile: boolean,
) {
  return menu
    .businessMenuSections(pl, menu.businessMenuAccess(role, grants), hasProfile, lookWords.pl)
    .map((rows) => rows.map(({ id }) => id));
}

it('keeps specialist grouping private to the menu module', () => {
  expect(menu).not.toHaveProperty('specialistSection');
});

it.each(['owner', 'manager'] as const)('keeps the %s menu independent of staff grants', (role) => {
  for (const grants of [undefined, null, {}, { manageTeam: false, viewReports: false }]) {
    expect(sections(role, grants, false)).toEqual([
      [
        'team',
        'services',
        'guard',
        ...(role === 'owner' ? ['history', 'brand'] : []),
        'look',
        'settings',
      ],
      ['messages', 'waitlist', 'reviews', 'happy', 'vouchers', 'loyalty', 'reports', 'orders'],
    ]);
  }
});

const personal = ['myClients', 'myWaitlist', 'myLink', 'reviews', 'vouchers'];

it('keeps only basic staff items when permissions are empty or withdrawn', () => {
  for (const grants of [undefined, null, {}, { manageShop: false, frontDesk: false }]) {
    expect(sections('staff', grants, true)).toEqual([['schedule'], personal, ['shop']]);
    expect(sections('staff', grants, false)).toEqual([[], ['reviews', 'vouchers'], []]);
  }
});

it('limits each partial staff grant to its own menu items', () => {
  expect(sections('staff', { manageServices: true }, true)).toEqual([
    ['schedule'],
    personal,
    ['shop', 'services'],
  ]);
  expect(sections('staff', { frontDesk: true, viewReports: true }, true)).toEqual([
    ['reports'],
    personal,
    ['shop'],
  ]);
  expect(sections('staff', { manageShop: true, viewOwnEarnings: true }, true)).toEqual([
    ['schedule', 'analysis', 'reports'],
    personal,
    ['orders'],
  ]);
});
