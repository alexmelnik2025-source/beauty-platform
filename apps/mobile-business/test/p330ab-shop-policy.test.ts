import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type Locale, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ShopPolicyRows } from '../src/screens/ShopPolicyRows';
import { shopPolicyWords } from '../src/screens/shopPolicyWords';

let toggle: (paused: boolean) => void;
let lifetime: AbortController;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Switch: ({ onValueChange }: { onValueChange: typeof toggle }) => {
    toggle = onValueChange;
    return null;
  },
}));
vi.mock('../src/screens/HistoryScreen', () => ({
  useScreenLifetime: () => ({ current: lifetime }),
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function render(locale: Locale, response: unknown = null) {
  lifetime = new AbortController();
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const update = vi.spyOn(api, 'updateLocation').mockResolvedValue(response as Location);
  const onSaved = vi.fn();
  const onRefresh = vi.fn();
  const html = renderToStaticMarkup(
    createElement(ShopPolicyRows, {
      api,
      locale,
      t: DICTIONARIES[locale],
      canEdit: true,
      onSaved,
      onRefresh,
      salon: {
        orgId: 'org',
        orgName: 'Org',
        locationId: 'loc',
        locationName: 'Salon',
        role: 'owner',
        city: 'Warsaw',
        currency: 'PLN',
      },
      location: {
        id: 'loc',
        version: 7,
        shopReservationDays: 23,
        shopLowStockAt: null,
      } as Location,
    }),
  );
  return { html, update, onSaved, onRefresh };
}

it.each([
  ['pl', '23 dni', 'Wyłączone'],
  ['en', '23 days', 'Off'],
  ['uk', '23 дні', 'Вимкнено'],
  ['ru', '23 дня', 'Отключено'],
] as const)('reads both complete %s rules at 320px and 200%% text', (locale, days, off) => {
  const { html } = render(locale);
  const w = shopPolicyWords[locale];
  expect(html).toContain('aria-label="' + [w.hold, w.missed, days].join(', ') + '"');
  expect(html).toContain('aria-label="' + [w.warn, w.low, off].join(', ') + '"');
  expect(html).toContain('flex-basis:100%');
});

it.each([
  null,
  { version: 8, shopReservationDays: '' },
  { version: 8, shopReservationDays: 91 },
  { version: 8, shopLowStockAt: '9'.repeat(5000) },
  { version: 8, shopLowStockAt: -1 },
  { version: 8, shopPaused: 'false' },
])('refreshes on invalid policy response %#', async (response) => {
  const { update, onSaved, onRefresh } = render('ru', response);
  toggle(true);
  await update.mock.results[0]!.value;
  expect(onSaved).not.toHaveBeenCalled();
  expect(onRefresh).toHaveBeenCalledOnce();
});

it('ignores a second tap and a late response after leaving', async () => {
  const { update, onSaved, onRefresh } = render('uk', { version: 8 });
  toggle(true);
  toggle(true);
  lifetime.abort();
  await update.mock.results[0]!.value;
  expect(update).toHaveBeenCalledOnce();
  expect(onSaved).not.toHaveBeenCalled();
  expect(onRefresh).not.toHaveBeenCalled();
});

it.each([
  [1, 0],
  [90, 100_000],
  [23, null],
] as const)(
  'accepts %i days and threshold %s with the pause field omitted',
  async (shopReservationDays, shopLowStockAt) => {
    const response = { version: 8, shopReservationDays, shopLowStockAt };
    const { update, onSaved, onRefresh } = render('pl', response);
    toggle(true);
    await update.mock.results[0]!.value;
    expect(onSaved).toHaveBeenCalledWith({ id: 'loc', ...response, shopPaused: true });
    expect(onRefresh).not.toHaveBeenCalled();
  },
);
