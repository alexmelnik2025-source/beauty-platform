import { expect, it } from 'vitest';
import type { ShippingOrder, ShopOrders } from '../src/api';
import { groupOrders, handable, orderCount, type WaitingOrder } from '../src/orderGroups';
import { splitVolume } from '../src/productVolume';

const today = '2027-01-01';
type Visit = ShopOrders['orders'][number];

function visit(id: string, row: Partial<Visit>, date = today, time = '12:00'): WaitingOrder {
  return {
    kind: 'visit',
    id,
    row: { id, appointmentId: 'a-' + id, canHandOver: true, ...row } as Visit,
    date,
    time,
    currency: 'PLN',
  };
}
function pickup(id: string, row: Partial<ShippingOrder>, date = today): WaitingOrder {
  return {
    kind: 'pickup',
    id,
    row: { id, ...row } as ShippingOrder,
    date,
    time: '15:00',
    currency: 'PLN',
  };
}
const ids = (groups: { orders: WaitingOrder[] }[]) => groups.map((g) => g.orders.map((o) => o.id));

it('joins a client by name and phone across visits and the shop', () => {
  const { today: cards } = groupOrders(
    [
      visit('1', { clientName: 'Anna Nowak', clientPhone: '+48 500 100 200' }),
      visit('2', { clientName: ' anna  nowak', clientPhone: '+48500100200' }),
      pickup('3', { name: 'Anna Nowak', phone: '+48500100200', email: 'a@example.com' }),
    ],
    today,
  );
  expect(ids(cards)).toEqual([['1', '2', '3']]);
  expect(orderCount(cards)).toBe(3);
});

it('never joins two people with one name, one family phone or no name at all', () => {
  const { today: cards } = groupOrders(
    [
      visit('1', { clientName: 'Anna', clientPhone: '500100200' }),
      visit('2', { clientName: 'Anna', clientPhone: '500100201' }),
      visit('3', { clientName: 'Piotr', clientPhone: '500100200' }),
      visit('4', { clientName: null, clientPhone: null }),
      visit('5', { clientName: null, clientPhone: null }),
      // The phone is hidden from a specialist, so the name alone proves nothing.
      visit('6', { clientName: 'Anna', clientPhone: null }),
      pickup('7', { name: 'Anna', phone: null, email: null }),
    ],
    today,
  );
  expect(cards).toHaveLength(7);
});

it('joins the products of one visit even without a contact', () => {
  const same = { appointmentId: 'same', clientName: null, clientPhone: null };
  expect(ids(groupOrders([visit('1', same), visit('2', same)], today).today)).toEqual([['1', '2']]);
  const other = { ...same, clientName: 'Jan' };
  expect(groupOrders([visit('1', same), visit('2', other)], today).today).toHaveLength(2);
});

it('does not add up different currencies', () => {
  const row = { clientName: 'Anna', clientPhone: '500100200' };
  const euro = { ...visit('2', row), currency: 'EUR' };
  expect(groupOrders([visit('1', row), euro], today).today).toHaveLength(2);
});

it('shows today first by time, then the freshest uncollected, then later days', () => {
  const sections = groupOrders(
    [
      visit('late', {}, today, '18:00'),
      visit('old', {}, '2026-12-20'),
      visit('early', {}, today, '09:00'),
      visit('next', {}, '2027-01-03'),
      visit('recent', {}, '2026-12-31'),
    ],
    today,
  );
  expect(ids(sections.today)).toEqual([['early'], ['late']]);
  expect(ids(sections.earlier)).toEqual([['recent'], ['old']]);
  expect(ids(sections.later)).toEqual([['next']]);
});

it('puts an older order of a client who comes today on the card of today', () => {
  const anna = { clientName: 'Anna', clientPhone: '500100200' };
  const sections = groupOrders([visit('old', anna, '2026-12-20'), visit('now', anna)], today);
  expect(ids(sections.today)).toEqual([['now', 'old']]);
  expect(sections.earlier).toEqual([]);
});

it('hands over a shop order at any time and a visit order only after the visit', () => {
  expect(handable(pickup('1', {}))).toBe(true);
  expect(handable(visit('2', { canHandOver: false }))).toBe(false);
});

it.each([
  ['Glinka 100 ml', 'Glinka', '100\u00a0ml'],
  ['Balsam – 7,5 g', 'Balsam', '7,5\u00a0g'],
  ['Шампунь 250 мл', 'Шампунь', '250\u00a0мл'],
  ['Wosk nr 5', 'Wosk nr 5', null],
  ['100 ml', '100 ml', null],
])('takes the volume off the name: %s', (title, name, volume) => {
  expect(splitVolume(title)).toEqual({ name, volume });
});
