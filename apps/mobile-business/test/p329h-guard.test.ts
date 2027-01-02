import { lookWords } from '../src/locales/lookWords';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { businessMenuAccess, businessMenuSections } from '../src/businessMenu';
import { mayManageGuard, unconfirmedWrite } from '../src/guard';
import { pl } from '../src/locales/pl';
import { OfflineError } from '../src/network';

type Role = Parameters<typeof mayManageGuard>[0];
type Grants = Parameters<typeof businessMenuAccess>[1];

// The menu computes visibility separately from the guard's permission check.
function checkAccess(role: Role, grants: Grants, expected: boolean) {
  expect(mayManageGuard(role, grants?.manageSettings)).toBe(expected);
  const access = businessMenuAccess(role, grants);
  for (const hasProfile of [false, true]) {
    const rows = businessMenuSections(pl, access, hasProfile, lookWords.pl).flat();
    expect(rows.some((row) => row.id === 'guard')).toBe(expected);
  }
}

describe('cancellation guard access', () => {
  it.each(['owner', 'manager'] as const)('keeps %s access independent of staff grants', (role) => {
    checkAccess(role, null, true);
    checkAccess(role, { manageSettings: false }, true);
  });

  it('uses the current settings grant after a role change, revocation or incomplete refresh', () => {
    const otherGrants = { frontDesk: true, manageTeam: true, manageShop: true, viewReports: true };
    checkAccess('manager', otherGrants, true);
    checkAccess('staff', otherGrants, false);
    checkAccess('staff', { manageSettings: true }, true);
    checkAccess('staff', { ...otherGrants, manageSettings: false }, false);
    checkAccess('staff', { manageSettings: true }, true);
    checkAccess('staff', null, false);
    checkAccess('staff', {}, false);
  });

  it.each([[null], ['true'], [1], [[true]], [{ enabled: true }]] as const)(
    'rejects a non-boolean settings grant %j for staff',
    (manageSettings) => {
      checkAccess('staff', { manageSettings } as unknown as Grants, false);
    },
  );

  it.each(['reception', 'specialist_pro', 'specialist', 'Owner', 'manager '])(
    'does not treat %s as a membership role even with a grant',
    (role) => {
      expect(mayManageGuard(role as Role, true)).toBe(false);
    },
  );

  it('distinguishes a denied release from a lost response before retrying', () => {
    expect(unconfirmedWrite(new ApiError(401, 'Unauthorized'))).toBe(false);
    expect(unconfirmedWrite(new ApiError(403, 'Forbidden'))).toBe(false);
    expect(unconfirmedWrite(new ApiError(408, 'Request timeout'))).toBe(true);
    expect(unconfirmedWrite(new OfflineError())).toBe(true);
  });
});
