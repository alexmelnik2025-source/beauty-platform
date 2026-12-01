import { describe, expect, it } from 'vitest';
import { businessMenuAccess } from '../src/businessMenu';

describe('business menu access', () => {
  it.each(['owner', 'manager'] as const)('opens both shelves for %s', (role) => {
    const access = businessMenuAccess(role);
    expect(access).toMatchObject({
      shop: true,
      orders: true,
      clients: true,
      settings: true,
      team: true,
      schedule: false,
      history: role === 'owner',
    });
  });
  it('lets reception open clients and pickup orders independently of catalog management', () => {
    expect(businessMenuAccess('staff', { frontDesk: true })).toMatchObject({
      clients: true,
      orders: true,
      shop: false,
      schedule: false,
      history: false,
    });
  });
  it('limits a specialist to their own schedule and any explicitly enabled earnings', () => {
    expect(businessMenuAccess('staff')).toMatchObject({
      clients: false,
      shop: false,
      orders: false,
      reports: false,
      schedule: true,
    });
    expect(businessMenuAccess('staff', { viewOwnEarnings: true }).reports).toBe(true);
  });
  it('uses individual Pro grants', () => {
    expect(
      businessMenuAccess('staff', { manageShop: true, manageServices: true, viewReports: true }),
    ).toMatchObject({
      shop: true,
      orders: true,
      reports: true,
      services: true,
      settings: false,
      clients: false,
      team: false,
    });
  });
});
