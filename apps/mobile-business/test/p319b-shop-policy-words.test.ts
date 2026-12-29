import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ShopPolicyRows } from '../src/screens/ShopPolicyRows';
import { holdLabel, shopPolicyWords } from '../src/screens/shopPolicyWords';
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Switch: () => null,
}));
vi.mock('../src/screens/HistoryScreen', () => ({
  useScreenLifetime: () => ({ current: new AbortController() }),
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const forms = {
  pl: ['dzień', 'dni', 'dni', 'dni'],
  en: ['day', 'days', 'days', 'days'],
  uk: ['день', 'дні', 'днів', 'день'],
  ru: ['день', 'дня', 'дней', 'день'],
} as const;

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'checks the %s shop policy dictionary and day labels',
  (locale) => {
    const words = shopPolicyWords[locale];
    expect(Object.keys(words).sort()).toEqual(Object.keys(shopPolicyWords.pl).sort());
    for (const [key, value] of Object.entries(words)) {
      if (key !== 'days') expect(value, key).toMatch(/\S/);
    }
    const [one, few, many, twentyOne] = forms[locale];
    expect(words.days).toEqual([one, few, many]);
    for (const [count, unit] of [
      [1, one],
      [2, few],
      [5, many],
      [14, many],
      [21, twentyOne],
      [22, few],
    ] as const) {
      expect(holdLabel(locale, count)).toBe(count + ' ' + unit);
    }
  },
);

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'shows the default hold period in %s at 320px with large text',
  (locale) => {
    const html = renderToStaticMarkup(
      createElement(ShopPolicyRows, {
        api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          role: 'owner',
          city: 'Warsaw',
          currency: 'PLN',
        },
        location: {} as Location,
        locale,
        t: DICTIONARIES[locale],
        canEdit: true,
        onSaved: vi.fn(),
        onRefresh: vi.fn(),
      }),
    );
    expect(html).toContain('flex-basis:100%');
    expect(html).toContain('14 ' + forms[locale][2] + ' ›');
  },
);
