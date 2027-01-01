import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, Location } from '../src/api';
import { pl } from '../src/locales/pl';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { ShippingSettingsCard } from '../src/screens/ShippingSettingsCard';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
const lifetime = new AbortController();
vi.mock('../src/screens/HistoryScreen', () => ({
  useScreenLifetime: () => ({ current: lifetime }),
}));
let save: () => Promise<void>;
vi.mock('../src/ui', async (original) => ({
  ...(await original<typeof import('../src/ui')>()),
  Button: ({ onPress }: { onPress: typeof save }) => {
    save = onPress;
    return null;
  },
}));

it('labels both amounts, submits exact grosze once and ignores a late confirmation', async () => {
  const { renderToStaticMarkup } = await vi.importActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  const updateLocation = vi.fn().mockResolvedValue({ version: 4 });
  const onSaved = vi.fn();
  const html = renderToStaticMarkup(
    createElement(ShippingSettingsCard, {
      initiallyOpen: true,
      locale: 'pl',
      t: pl,
      salon: { orgId: 'org', locationId: 'salon', currency: 'PLN' } as SalonChoice,
      location: {
        version: 3,
        shopFulfillment: ['pickup_at_salon', 'shipping'],
        shippingPriceGrosze: 9,
        freeShippingFromGrosze: 10000000,
      } as Location,
      api: { updateLocation } as unknown as BusinessApi,
      canEdit: true,
      onSaved,
      onRefresh: vi.fn(),
    }),
  );
  for (const label of [pl.shipping.price, pl.shipping.threshold])
    expect(html).toContain('aria-label="' + label + ' (zł)"');
  const first = save();
  const second = save();
  lifetime.abort();
  await Promise.all([first, second]);
  expect(updateLocation).toHaveBeenCalledTimes(1);
  expect(updateLocation).toHaveBeenCalledWith(
    'org',
    'salon',
    3,
    expect.objectContaining({
      shippingPriceGrosze: 9,
      freeShippingFromGrosze: 10000000,
    }),
  );
  expect(onSaved).not.toHaveBeenCalled();
});
