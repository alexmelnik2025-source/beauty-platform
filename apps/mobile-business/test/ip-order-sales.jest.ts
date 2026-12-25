import { expect, it, jest } from '@jest/globals';
import type { BusinessApi } from '../src/api';
import { changeSaleStaff, reservationAction } from '../src/orderSales';
import type { SalonChoice } from '../src/screens/SalonsScreen';

const owner: SalonChoice = {
  orgId: 'a/b',
  locationId: 'main hall',
  role: 'owner',
  orgName: 'Salon',
  locationName: 'Main',
  city: 'Warsaw',
  currency: 'PLN',
};
const path = '/v1/organizations/a%2Fb/locations/main%20hall/appointments/v%231';

function transport() {
  const calls = { authed: jest.fn(), reservationAction: jest.fn() };
  return { ...calls, api: calls as unknown as BusinessApi };
}

it.each<[SalonChoice['role'], 'cancel' | 'hand-over', string | null | undefined]>([
  ['owner', 'hand-over', undefined],
  ['owner', 'cancel', 'staff1'],
  ['manager', 'hand-over', 'staff1'],
  ['staff', 'hand-over', null],
])('uses the standard %s request for %s with choice %s', (role, action, choice) => {
  const calls = transport();
  reservationAction(calls.api, { ...owner, role }, 'v#1', 'r/2', action, choice);
  expect(calls.reservationAction).toHaveBeenCalledWith('a/b', 'main hall', 'v#1', 'r/2', action);
  expect(calls.authed).not.toHaveBeenCalled();
});

it.each(['staff1', null])('hands over with explicit owner choice %s', (saleStaffId) => {
  const calls = transport();
  reservationAction(calls.api, owner, 'v#1', 'r/2', 'hand-over', saleStaffId);
  expect(calls.authed).toHaveBeenCalledWith('POST', path + '/reservations/r%2F2/hand-over', {
    saleStaffId,
  });
  expect(calls.reservationAction).not.toHaveBeenCalled();
});

it.each(['staff1', null])('updates the sold product with staff choice %s', (saleStaffId) => {
  const calls = transport();
  changeSaleStaff(calls.api, owner, 'v#1', 'sale?2', saleStaffId);
  expect(calls.authed).toHaveBeenCalledWith('PATCH', path + '/products/sale%3F2', { saleStaffId });
});
