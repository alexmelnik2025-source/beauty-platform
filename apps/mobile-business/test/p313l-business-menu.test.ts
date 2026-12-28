import { describe, expect, it } from 'vitest';
import { businessMenuAccess, businessMenuSections } from '../src/businessMenu';
import { pl } from '../src/locales/pl';

describe('staff menu and tabs', () => {
  it('matches the server analysis gate for staff with salon-wide reports', () => {
    const access = businessMenuAccess('staff', { viewReports: true, viewOwnEarnings: false });
    const work = (hasProfile: boolean) =>
      businessMenuSections(pl, access, hasProfile)[0]?.map(({ id }) => id);
    expect(work(true)).toEqual(['schedule', 'analysis', 'reports']);
    expect(work(false)).toEqual(['reports']);
  });

  it('uses the basic staff menu when the server returns null permissions', () => {
    expect(businessMenuAccess('staff', null)).toEqual(businessMenuAccess('staff'));
  });

  it('keeps schedule and sales when malformed flags do not enable the corresponding tabs', () => {
    const permissions = JSON.parse('{"frontDesk":"false","manageShop":"false"}') as Parameters<
      typeof businessMenuAccess
    >[1];
    const access = businessMenuAccess('staff', permissions);
    expect(access).toMatchObject({ clients: false, orders: false, shop: false });
    const ids = businessMenuSections(pl, access, true)
      .flat()
      .map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining(['schedule', 'shop']));
  });
});
