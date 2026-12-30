import { beforeEach, expect, it, jest } from '@jest/globals';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { Image, Pressable } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { DiscountedTime } from '../src/screens/DiscountedTime';
import { WalletProgress } from '../src/screens/WalletProgress';
import { ProfileCatalogContext, ProfileEmpty } from '../src/screens/ProfileEmpty';
import { HomeIcon } from '../src/screens/home/HomeIcon';

jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('react-native', () => ({
  Platform: { OS: 'web', select: ({ web }: { web: unknown }) => web },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: ({ accessible, accessibilityLabel, ...props }: import('react-native').ViewProps) =>
    h('div', { ...props, 'aria-label': accessible ? accessibilityLabel : undefined } as object),
  Text: 'span',
  Image: jest.fn(() => null),
  Pressable: jest.fn(({ children }: { children: ReactNode }) => children),
}));
jest.mock('../src/screens/home/icons/all.png', () => 'all');
jest.mock('../src/screens/home/icons/barber.png', () => 'barber');
jest.mock('../src/screens/home/icons/hairdresser.png', () => 'hairdresser');
jest.mock('../src/screens/home/icons/nails.png', () => 'nails');
jest.mock('../src/screens/home/icons/cosmetologist.png', () => 'cosmetologist');
jest.mock('../src/screens/home/icons/brows_lashes.png', () => 'brows_lashes');
jest.mock('../src/screens/home/icons/makeup.png', () => 'makeup');
jest.mock('../src/screens/home/icons/massage.png', () => 'massage');
jest.mock('../src/screens/home/icons/location.png', () => 'location');
jest.mock('../src/screens/home/icons/search.png', () => 'search');
beforeEach(() => {
  jest.clearAllMocks();
});
const slot = { time: '00:00', labels: DICTIONARIES.pl.visit, disabled: false, onPress: jest.fn() };
it.each([0, -1, 101, NaN, Infinity])(
  'keeps the time and plain price without a misleading discount (%s)',
  (percent) => {
    const html = render(h(DiscountedTime, { ...slot, percent, listPrice: '80 zł' }));
    expect(html).toContain('00:00</span>');
    expect(html).toContain('80 zł');
    expect(html).not.toMatch(/%<|line-through/);
    expect(jest.mocked(Pressable).mock.lastCall?.[0].accessibilityLabel).toBe(
      '00:00 · ' + slot.labels.price + ' 80 zł',
    );
  },
);
it.each(Object.entries(DICTIONARIES))('keeps full labels at double font size (%s)', (_, t) => {
  const price = '123 456 789,00 zł';
  const html = render(
    h(DiscountedTime, { ...slot, labels: t.visit, percent: 100, listPrice: price, disabled: true }),
  );
  expect(html).toContain('00:00 · −100%');
  expect(html).toContain('line-through');
  const button = jest.mocked(Pressable).mock.lastCall![0];
  expect(button).toMatchObject({
    accessibilityRole: 'button',
    accessibilityState: { disabled: true },
    disabled: true,
    accessibilityLabel: `00:00 · ${t.visit.price} ${price} · ${t.visit.discount} −100%`,
  });
  if (typeof button.style !== 'function') throw Error('Expected native pressable style');
  expect(([button.style({ pressed: false })] as unknown[]).flat(Infinity)).toContainEqual(
    expect.objectContaining({ width: '100%' }),
  );
  const message = t.favorites.empty.repeat(8);
  const action = t.catalog.title.repeat(6);
  const empty = h(ProfileEmpty, { message, action });
  const status = render(empty);
  expect(status).toContain(message);
  expect(status).toContain('overflow-wrap:anywhere');
  expect(status).toContain('aria-live="polite"');
  expect(status).not.toContain(action);
  const open = jest.fn();
  expect(render(h(ProfileCatalogContext.Provider, { value: open }, empty))).toContain(action);
  const catalog = jest.mocked(Pressable).mock.lastCall![0];
  expect(catalog.accessibilityLabel).toBe(action);
  for (let i = 0; i < 2; i++) catalog.onPress?.({} as import('react-native').GestureResponderEvent);
  expect(open).toHaveBeenCalledTimes(1);
});
it.each([
  [0, 0, 0],
  [-1, 10, 0],
  [0, 10, 0],
  [10, 10, 100],
  [11, 10, 100],
  [1, 400, 0.25],
  [399, 400, 99.75],
])('shows and announces %s of %s', (value, total, percent) => {
  const html = render(h(WalletProgress, { value, total, label: 'Saldo' }));
  expect(html).toContain('aria-label="Saldo"');
  expect(html).toContain('role="progressbar"');
  expect(html).toContain(`aria-valuenow="${percent}"`);
  expect(html).toContain(`width:${percent}%`);
});
it('omits incomplete balances', () => {
  expect(render(h(WalletProgress, { value: NaN, total: 1, label: 'Saldo' }))).toBe('');
});
it.each([
  'all',
  'barber',
  'hairdresser',
  'nails',
  'cosmetologist',
  'brows_lashes',
  'makeup',
  'massage',
  'location',
  'search',
] as const)('keeps %s decorative', (name) => {
  render(h(HomeIcon, { name }));
  expect(jest.mocked(Image).mock.lastCall?.[0]).toMatchObject({
    accessible: false,
    'aria-hidden': true,
    source: name,
    style: { width: 32, height: 32 },
  });
});
