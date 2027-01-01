import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type Location } from '../src/api';
import { pl } from '../src/locales/pl';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { ShippingSettingsCard } from '../src/screens/ShippingSettingsCard';

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/HistoryScreen', () => ({
  useScreenLifetime: () => ({ current: new AbortController() }),
}));
let save: () => Promise<void>;
vi.mock('../src/ui', async (original) => ({
  ...(await original<typeof import('../src/ui')>()),
  Button: ({ onPress }: { onPress: typeof save }) => {
    save = onPress;
    return null;
  },
}));

const current = {
  version: 3,
  shopFulfillment: ['pickup_at_salon', 'shipping'],
  shippingPriceGrosze: 1250,
  freeShippingFromGrosze: null,
  shippingNote: null,
} as Location;
const saved = { ...current, version: 4 };

function setup() {
  const updateLocation = vi.fn().mockResolvedValue(saved);
  const location = vi.fn().mockResolvedValue(saved);
  const onSaved = vi.fn();
  renderToStaticMarkup(
    createElement(ShippingSettingsCard, {
      initiallyOpen: true,
      locale: 'pl',
      t: pl,
      salon: { orgId: 'org', locationId: 'salon', currency: 'PLN' } as SalonChoice,
      location: current,
      api: { updateLocation, location } as unknown as BusinessApi,
      canEdit: true,
      onSaved,
      onRefresh: vi.fn(),
    }),
  );
  return { updateLocation, location, onSaved };
}

it('does not confirm a PATCH without a version and checks before resending', async () => {
  const { updateLocation, onSaved } = setup();
  updateLocation.mockResolvedValueOnce({});
  await save();
  expect(onSaved).not.toHaveBeenCalled();
  await save();
  expect(updateLocation).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(saved);
});

it.each([new TypeError(), new ApiError(200, 'Invalid JSON response')])(
  'keeps checking an uncertain write after a failed read (%#)',
  async (error) => {
    const { updateLocation, location, onSaved } = setup();
    updateLocation.mockRejectedValueOnce(error);
    location.mockRejectedValueOnce(new ApiError(503, 'Unavailable'));
    await save();
    await save();
    await save();
    expect(location).toHaveBeenCalledTimes(2);
    expect(updateLocation).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(saved);
  },
);

it('does not replace the salon with an incomplete retry response', async () => {
  const { updateLocation, location, onSaved } = setup();
  updateLocation.mockRejectedValueOnce(new TypeError());
  location.mockResolvedValueOnce({ version: 4 });
  await save();
  await save();
  expect(onSaved).not.toHaveBeenCalled();
  await save();
  expect(onSaved).toHaveBeenCalledWith(saved);
  expect(updateLocation).toHaveBeenCalledTimes(1);
});

it('still merges a versioned partial PATCH and blocks a second tap', async () => {
  const { updateLocation, onSaved } = setup();
  updateLocation.mockResolvedValueOnce({ version: 4 });
  await Promise.all([save(), save()]);
  expect(updateLocation).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(saved);
});
