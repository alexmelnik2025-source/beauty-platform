import { expect, it } from 'vitest';
import { findPickup, isPickupCode, matchPickup, scannedPickupCode } from '../src/pickupCode';

const order = { id: 'aB13cd42-0001', status: 'accepted', pickupAt: '2027-01-02' } as const;

it('rejects a valid-looking code one digit off even when it occurs later in the id', () => {
  const wrong = '# AB13 cd43';
  const orders = [{ ...order, id: 'aB13cd42-0001-4000-8000-0000ab13cd43' }];
  expect(isPickupCode(wrong)).toBe(true);
  expect(findPickup(orders, wrong)).toBeUndefined();
  expect(matchPickup(orders, wrong)).toBeUndefined();
});

it('cannot repeat a scanned handover by retyping the code with different case and spacing', () => {
  const scanned = scannedPickupCode('Ab13CD42');
  expect(scanned).toBe('AB13CD42');
  expect(matchPickup([order], scanned!)).toBe(order);

  const delivered = { ...order, status: 'delivered' } as const;
  const typed = ' # aB 13\u202fCd 42 ';
  expect(findPickup([delivered], typed)).toBe(delivered);
  expect(matchPickup([delivered], typed)).toBeUndefined();
});

it('rejects active pickups whose prefixes differ only in case in either list order', () => {
  const other = { ...order, id: 'Ab13CD42-0002', status: 'new' } as const;
  for (const orders of [
    [order, other],
    [other, order],
  ]) {
    expect(findPickup(orders, 'ab13 cd42')).toBeUndefined();
    expect(matchPickup(orders, 'AB13CD42')).toBeUndefined();
  }
});
