import { createElement, type ReactNode } from 'react';
import { Pressable } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi, ShippingOrder } from '../src/api';
import { pl } from '../src/locales/pl';
import { ShippingOrderRow } from '../src/screens/ShippingOrderRow';
import type { SalonChoice } from '../src/screens/SalonsScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Pressable: vi.fn(() => null),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
afterEach(() => vi.clearAllMocks());

const item = { name: 'Gel', quantity: 1, productId: 'gel', unitPriceGrosze: 2500 };
const order: ShippingOrder = {
  id: 'order',
  locationId: 'loc',
  status: 'new',
  name: 'Jan',
  email: null,
  phone: null,
  createdAt: '2026-12-27T23:30:00Z',
  street: 'Kwiatowa 1',
  postalCode: '00-001',
  city: 'Warszawa',
  country: 'PL',
  paymentMethod: 'cod',
  carrier: null,
  trackingNumber: null,
  shippingGrosze: 0,
  totalGrosze: 2500,
  currency: 'PLN',
  items: [item],
};

it.each([
  ['missing creation date', { createdAt: undefined }],
  ['missing carrier', { carrier: null }],
  ['missing street', { street: undefined }],
  ['blank postal code', { postalCode: ' ' }],
  ['missing city', { city: null }],
  ['empty cart', { items: [] }],
  ['zero quantity', { items: [{ ...item, quantity: 0 }] }],
  ['fractional quantity', { items: [{ ...item, quantity: 1.5 }] }],
  ['invalid history date', { deliveredAt: 'invalid' }],
  ['missing tracking number', { trackingNumber: null }],
] as const)('verifies a status reply with %s and accepts a complete retry', async (_, patch) => {
  const deliver = 'carrier' in patch || 'deliveredAt' in patch || 'trackingNumber' in patch;
  const current: ShippingOrder = deliver
    ? { ...order, status: 'shipped', carrier: 'dpd', trackingNumber: '123' }
    : order;
  const updated = { ...current, status: deliver ? 'delivered' : 'accepted' };
  const onChanged = vi.fn();
  const onVerify = vi.fn();
  const onBusyChange = vi.fn();
  const updateShippingOrder = vi
    .fn()
    .mockResolvedValueOnce({ ...updated, ...patch })
    .mockResolvedValueOnce(updated);
  renderToStaticMarkup(
    createElement(ShippingOrderRow, {
      api: { updateShippingOrder } as unknown as BusinessApi,
      salon: { orgId: 'org', locationId: 'loc' } as SalonChoice,
      order: current,
      locale: 'pl',
      t: pl,
      disabled: false,
      largeText: true,
      onBusyChange,
      onVerify,
      onChanged,
    }),
  );
  const label = deliver ? pl.shipping.deliver : pl.shipping.accept;
  const button = vi.mocked(Pressable).mock.calls.find(([p]) => p.accessibilityLabel === label)![0];
  const press = () => button.onPress!({} as never);
  await Promise.all([press(), press()]);
  expect(updateShippingOrder).toHaveBeenCalledTimes(1);
  expect(onChanged).not.toHaveBeenCalled();
  expect(onVerify).toHaveBeenCalledTimes(1);
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  await press();
  expect(onChanged).toHaveBeenCalledWith(updated);
  expect(onVerify).toHaveBeenCalledTimes(1);
});
