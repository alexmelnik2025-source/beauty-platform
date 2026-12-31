import { beforeEach, expect, it, jest } from '@jest/globals';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { Pressable, View, type GestureResponderEvent } from 'react-native';
import { ProfileCatalogContext, ProfileEmpty } from '../src/screens/ProfileEmpty';
import { WalletProgress } from '../src/screens/WalletProgress';
import { homeDistrict } from '../src/screens/home/homeDistrict';
import { visitRows } from '../src/screens/visitRows';

jest.mock('react-native', () => ({
  Platform: { OS: 'web', select: ({ web }: { web: unknown }) => web },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: 'span',
  View: jest.fn(({ children }: { children: ReactNode }) => children),
  Pressable: jest.fn(({ children }: { children: ReactNode }) => children),
}));

beforeEach(() => {
  jest.clearAllMocks();
});

function profile(message: string, action: string, open = jest.fn()) {
  return render(
    h(ProfileCatalogContext.Provider, { value: open }, h(ProfileEmpty, { message, action })),
  );
}

it('keeps the message without an unnamed catalog button', () => {
  expect(profile('0', ' \n ')).toContain('>0<');
  expect(Pressable).not.toHaveBeenCalled();
});

it('skips blank live regions while keeping the catalog action at 320px and 200%', () => {
  const open = jest.fn();
  const action = 'Catalog '.repeat(12);
  expect(profile('  ', action, open)).not.toContain('role="status"');
  const button = jest.mocked(Pressable).mock.lastCall?.[0];
  expect(button?.accessibilityLabel).toBe(action);
  for (let i = 0; i < 2; i++) button?.onPress?.({} as GestureResponderEvent);
  expect(open).toHaveBeenCalledTimes(1);
});

it('keeps a zero balance with a full spoken label and no fill', () => {
  const label = 'Balance 0 / 100'.repeat(12);
  render(h(WalletProgress, { label, value: 0, total: 100 }));
  const [bar, fill] = jest.mocked(View).mock.calls;
  expect(bar?.[0]).toMatchObject({
    accessibilityLabel: label,
    role: 'progressbar',
    'aria-valuenow': 0,
  });
  expect(fill?.[0].style).toMatchObject({ width: '0%' });
});

it('keeps an unlabeled bar visual only', () => {
  render(h(WalletProgress, { label: '  ', value: 1, total: 2 }));
  const [bar, fill] = jest.mocked(View).mock.calls;
  expect(bar?.[0].accessible).toBe(false);
  expect(bar?.[0].role).toBeUndefined();
  expect(fill?.[0].style).toMatchObject({ width: '50%' });
});

it('does not count backwards from the last visit for a nonpositive limit', () => {
  const visits = [{ date: '2026-12-31' }, { date: '2027-01-01' }];
  expect(visitRows(visits, 0)).toEqual([]);
  expect(visitRows(visits, -1)).toEqual([]);
});

it('skips null records and avoids a day heading for a blank date', () => {
  const visit = { date: '2026-12-31' };
  const blank = { date: ' ' };
  const items = [visit, null, visit, blank, visit];
  expect(visitRows(items, 5)).toEqual([
    { visit, startsDay: true },
    { visit, startsDay: false },
    { visit: blank, startsDay: false },
    { visit, startsDay: true },
  ]);
});

it('returns no web district for missing or zero coordinates even with overlapping calls', async () => {
  const first = homeDistrict({ latitude: 0, longitude: 0 });
  await expect(homeDistrict(null)).resolves.toBeNull();
  await expect(first).resolves.toBeNull();
});
