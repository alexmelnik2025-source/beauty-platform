import { expect, it, jest } from '@jest/globals';
import type { BusinessApi } from '../src/api';
import { changeSaleStaff, reservationAction } from '../src/orderSales';
import type { SalonChoice } from '../src/screens/SalonsScreen';

const owner: SalonChoice = {
  orgId: 'org/1',
  orgName: 'Salon',
  locationId: 'loc #2',
  locationName: 'Center',
  role: 'owner',
  city: 'Warsaw',
  currency: 'PLN',
};
const path = '/v1/organizations/org%2F1/locations/loc%20%232/appointments/visit%3F3';

function transport() {
  const result = { items: [] };
  const authed = jest.fn(async () => result);
  const standard = jest.fn(async () => result);
  const api = { authed, reservationAction: standard } as unknown as BusinessApi;
  return { api, authed, standard, result };
}

it.each<[SalonChoice['role'], 'cancel' | 'hand-over', string | null | undefined]>([
  ['owner', 'hand-over', undefined],
  ['owner', 'cancel', 'staff1'],
  ['manager', 'hand-over', 'staff1'],
  ['staff', 'hand-over', null],
])('uses the standard action for %s / %s / %s', async (role, action, staff) => {
  const { api, authed, standard, result } = transport();
  expect(await reservationAction(api, { ...owner, role }, 'visit?3', 'res/4', action, staff)).toBe(
    result,
  );
  expect(standard).toHaveBeenCalledTimes(1);
  expect(standard).toHaveBeenCalledWith('org/1', 'loc #2', 'visit?3', 'res/4', action);
  expect(authed).not.toHaveBeenCalled();
});

it.each(['staff1', null])('hands over with explicit owner choice %s', async (saleStaffId) => {
  const { api, authed, standard, result } = transport();
  expect(await reservationAction(api, owner, 'visit?3', 'res/4', 'hand-over', saleStaffId)).toBe(
    result,
  );
  expect(authed).toHaveBeenCalledTimes(1);
  expect(authed).toHaveBeenCalledWith('POST', path + '/reservations/res%2F4/hand-over', {
    saleStaffId,
  });
  expect(standard).not.toHaveBeenCalled();
});

it.each(['staff2', null])('updates the sale with staff choice %s', async (saleStaffId) => {
  const { api, authed, standard, result } = transport();
  expect(await changeSaleStaff(api, owner, 'visit?3', 'sale%5', saleStaffId)).toBe(result);
  expect(authed).toHaveBeenCalledTimes(1);
  expect(authed).toHaveBeenCalledWith('PATCH', path + '/products/sale%255', { saleStaffId });
  expect(standard).not.toHaveBeenCalled();
});
