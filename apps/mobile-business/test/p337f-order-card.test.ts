import { createElement as h, type ReactNode } from 'react';
import { Text } from 'react-native';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { changeSaleStaff, reservationAction } from '../src/orderSales';
import { OrderCard } from '../src/screens/OrderCard';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { OrdersBusy } from '../src/screens/ShippingOrderRow';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/screens/ShippingOrderRow', async () => ({
  OrdersBusy: (await import('react')).createContext(false),
}));
vi.mock('../src/screens/OrderSheet', () => ({ OrderPhoto: () => null }));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function card(props: Partial<Parameters<typeof OrderCard>[0]>, busy = false) {
  return render(
    h(
      OrdersBusy.Provider,
      { value: busy },
      h(OrderCard, {
        api: {} as BusinessApi,
        client: 'Anna',
        product: '',
        detail: '0,01 zł',
        label: '',
        onPress: vi.fn(),
        ...props,
      }),
    ),
  );
}

it('keeps the action visible and announced when the status is blank and items are missing', () => {
  const html = card({ finished: ' \t ', action: 'Wydaj' });
  expect(html).toContain('>Wydaj<');
  expect(html).toContain('aria-label="Wydaj · Anna · 0,01 zł"');
});

it('keeps the supplied status instead of an empty action button', () => {
  const html = card({ action: '  ', children: h(Text, null, 'Oczekuje') });
  expect(html).toContain('Oczekuje');
});

it('keeps an unfamiliar status and the last grosz readable at 320px and 200%', () => {
  const finished = 'Weryfikacja zamówienia z innego salonu';
  const html = card({ finished, action: 'Wydaj' });
  expect(html).toContain('>' + finished + '<');
  expect(html).toContain('>0,01 zł<');
  expect(html).toContain('aria-label="' + finished + ' · Anna · 0,01 zł"');
  expect(html).toContain('flex-basis:100%');
  expect(html).not.toContain('Wydaj');
});

it('blocks repeat presses during processing and allows retry unless the order is stale', () => {
  const props = { action: 'Wydaj' };
  expect(card(props, true)).toContain('aria-disabled="true"');
  expect(card({ ...props, disabled: true })).toContain('aria-disabled="true"');
  expect(card(props)).not.toContain('aria-disabled="true"');
});

const owner = { orgId: 'org', locationId: 'loc', role: 'owner' } as SalonChoice;
it('retries a failed hand-over with the same seller and preserves an unknown reservation status', async () => {
  const reply = {
    reservations: [{ id: 'one', status: 'pending_review', totalGrosze: 1 }],
    toHandGrosze: 1,
  };
  const offline = new Error('offline');
  const authed = vi.fn().mockRejectedValueOnce(offline).mockResolvedValueOnce(reply);
  const api = { authed } as unknown as BusinessApi;
  const handOver = () => reservationAction(api, owner, 'visit', 'one', 'hand-over', 'staff');
  await expect(handOver()).rejects.toBe(offline);
  await expect(handOver()).resolves.toStrictEqual(reply);
  expect(authed).toHaveBeenCalledTimes(2);
  expect(authed.mock.calls[1]).toEqual(authed.mock.calls[0]);
  expect(authed.mock.calls[1]?.[2]).toEqual({ saleStaffId: 'staff' });
});

it('isolates a late sale update from the next visit after leaving the first order', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const empty = { sales: [], totalGrosze: 0 };
  const authed = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(empty);
  const api = { authed } as unknown as BusinessApi;
  const first = changeSaleStaff(api, owner, 'first', 'sale', 'staff');
  const next = await changeSaleStaff(api, owner, 'next', 'sale', null);
  const late = { sales: [{ id: 'sale', totalGrosze: 10001 }], totalGrosze: 10001 };
  finish(late);
  await expect(first).resolves.toStrictEqual(late);
  expect(next).toStrictEqual({ sales: [], totalGrosze: 0 });
  expect(authed.mock.calls.map((call) => call[1])).toEqual(
    ['first', 'next'].map(
      (id) => '/v1/organizations/org/locations/loc/appointments/' + id + '/products/sale',
    ),
  );
});
