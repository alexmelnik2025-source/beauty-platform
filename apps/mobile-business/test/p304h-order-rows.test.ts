import { createElement, type ReactNode } from 'react';
import { Pressable } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi, ShippingOrder } from '../src/api';
import { pl } from '../src/locales/pl';
import { pickupDesk } from '../src/pickupWords';
import { PickupSearch } from '../src/screens/PickupSearch';
import { ShippingOrderRow } from '../src/screens/ShippingOrderRow';
import type { SalonChoice } from '../src/screens/SalonsScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Pressable: vi.fn(() => null),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
afterEach(() => vi.clearAllMocks());

function search(value: string, orders: ShippingOrder[] | null = []) {
  return render(
    createElement(PickupSearch, {
      locale: 'pl',
      value,
      orders,
      change: vi.fn(),
      disabled: false,
      close: pl.shipping.back,
      hasMatches: false,
      canScan: true,
    }),
  );
}

it('reports an unmatched hash, but waits for orders and ignores whitespace', () => {
  expect(search(' # ')).toContain(pickupDesk.pl.missing);
  expect(search('#', null)).not.toContain(pickupDesk.pl.missing);
  expect(search('  ')).not.toContain(pickupDesk.pl.missing);
});

it('links the pickup error to the search field for web screen readers', () => {
  const html = search('ABCD1234');
  const input = html.match(/<input[^>]*>/)?.[0];
  expect(input).toContain('aria-invalid="true"');
  const id = input?.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(id).toBeTruthy();
  expect(html.split('id="' + id + '"')[1]?.split('</div>')[0]).toContain(pickupDesk.pl.missing);
});

const order = {
  id: 'courier',
  status: 'new',
  name: 'Jan',
  totalGrosze: 2500,
  currency: 'PLN',
  items: [{ name: 'Gel', quantity: 1, productId: 'gel', unitPriceGrosze: 2500 }],
} as ShippingOrder;
const accepted = { ...order, status: 'accepted' as const };

it.each([
  { ...accepted, items: undefined },
  { ...accepted, items: [null] },
  { ...accepted, items: [{ name: 'Gel' }] },
  { ...accepted, name: undefined },
  { ...accepted, totalGrosze: undefined },
  { ...accepted, currency: undefined },
  { ...accepted, id: 'other' },
  order,
])(
  'verifies an inconsistent shipping update before replacing the cached order (%#)',
  async (reply) => {
    const onChanged = vi.fn();
    const onVerify = vi.fn();
    const updateShippingOrder = vi
      .fn()
      .mockResolvedValueOnce(reply)
      .mockResolvedValueOnce(accepted);
    render(
      createElement(ShippingOrderRow, {
        api: { updateShippingOrder } as unknown as BusinessApi,
        salon: { orgId: 'org', locationId: 'loc' } as SalonChoice,
        order,
        locale: 'pl',
        t: pl,
        disabled: false,
        onBusyChange: vi.fn(),
        onVerify,
        onChanged,
      }),
    );
    const accept = vi
      .mocked(Pressable)
      .mock.calls.find(([p]) => p.accessibilityLabel === pl.shipping.accept)![0];
    await accept.onPress!({} as never);
    expect(onChanged).not.toHaveBeenCalled();
    expect(onVerify).toHaveBeenCalledTimes(1);
    await accept.onPress!({} as never);
    expect(onChanged).toHaveBeenCalledWith(accepted);
  },
);
