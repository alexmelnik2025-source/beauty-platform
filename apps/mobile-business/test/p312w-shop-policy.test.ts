import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ShopPolicyRows } from '../src/screens/ShopPolicyRows';

let toggle: (paused: boolean) => void;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  Switch: ({ onValueChange }: { onValueChange: typeof toggle }) => {
    toggle = onValueChange;
    return null;
  },
}));
vi.mock('../src/screens/HistoryScreen', () => ({
  useScreenLifetime: () => ({ current: new AbortController() }),
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

async function pause(response: unknown) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const update = vi.spyOn(api, 'updateLocation').mockResolvedValue(response as Location);
  const onSaved = vi.fn();
  const onRefresh = vi.fn();
  renderToStaticMarkup(
    createElement(ShopPolicyRows, {
      api,
      salon: {
        orgId: 'org',
        orgName: 'Org',
        locationId: 'loc',
        locationName: 'Salon',
        role: 'owner',
        city: 'Warsaw',
        currency: 'PLN',
      },
      location: { id: 'loc', version: 7, shopPaused: false, shopLowStockAt: 0 } as Location,
      locale: 'en',
      t: DICTIONARIES.en,
      canEdit: true,
      onSaved,
      onRefresh,
    }),
  );
  toggle(true);
  expect(update).toHaveBeenCalledWith('org', 'loc', 7, { shopPaused: true });
  await update.mock.results[0]!.value;
  return { onSaved, onRefresh };
}

it.each([{}, { version: 7 }, { version: '8' }, { id: 'other', version: 8 }])(
  'reloads instead of confirming a pause with an invalid location response %j',
  async (response) => {
    const { onSaved, onRefresh } = await pause(response);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalledOnce();
  },
);

it('accepts a new version while retaining omitted settings', async () => {
  const { onSaved, onRefresh } = await pause({ version: 8 });
  expect(onSaved).toHaveBeenCalledWith({
    id: 'loc',
    version: 8,
    shopPaused: true,
    shopLowStockAt: 0,
  });
  expect(onRefresh).not.toHaveBeenCalled();
});
