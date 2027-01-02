import React, { act, createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { drinkEmoji } from '../src/drinkEmoji';
import { fill, LOCALES } from '../src/i18n';
import { chipStyles } from '../src/screens/chipStyles';
import { FilterChip } from '../src/screens/ClientFiltersSheet';
import { newSalonLabels } from '../src/screens/newSalonLabels';
import { promotionStaffCopy } from '../src/screens/promotionStaffCopy';
import { TabPageContext, useTabPage } from '../src/tabPage';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
afterEach(() => {
  vi.unstubAllGlobals();
});

const drinks = {
  pl: ['KAWA LATTE', 'HERBATA', 'WODA', 'SOK', 'PIWO', 'WINO'],
  en: ['COFFEE LATTE', 'TEA', 'WATER', 'JUICE', 'BEER', 'WINE'],
  uk: ['КАВА ЛАТЕ', 'ЧАЙ', 'ВОДА', 'СІК', 'ПИВО', 'ВИНО'],
  ru: ['КОФЕ ЛАТТЕ', 'ЧАЙ', 'ВОДА', 'СОК', 'ПИВО', 'ВИНО'],
};
// The picture is guessed for these four languages; the others get the generic cup.
it.each(Object.keys(drinks) as (keyof typeof drinks)[])(
  'recognizes %s drinks after a long prefix and prioritizes milk over coffee',
  (locale) => {
    const prefix = '🌿 '.repeat(250);
    expect(drinks[locale].map((name) => drinkEmoji(prefix + name))).toEqual([
      '🥛',
      '🍵',
      '💧',
      '🧃',
      '🍺',
      '🍷',
    ]);
  },
);
it.each(['   ', 'wysoki', '🍋'.repeat(1000)])(
  'uses the generic cup for unknown drink %#',
  (name) => {
    expect(drinkEmoji(name)).toBe('🥤');
  },
);

it.each(LOCALES)('keeps company, salon and validation prompts distinct in %s', (locale) => {
  const labels = newSalonLabels[locale];
  expect(new Set(Object.values(labels).map((value) => value.trim())).size).toBe(6);
  // Greek writes its question mark as a semicolon.
  const question = locale === 'el' ? /;$/ : /\?$/;
  expect(labels.orgName).toMatch(question);
  expect(labels.locationName).toMatch(question);
});

it.each(LOCALES)('preserves long names and the full %s selection count on chips', (locale) => {
  vi.stubGlobal('React', React);
  const name = 'Zoë-Марія '.repeat(40).trim();
  const staff = promotionStaffCopy[locale];
  const selected = fill(staff.selected, { count: '123456789' });
  expect(selected.match(/\d+/g)).toEqual(['123456789']);
  expect(selected).not.toMatch(/[{}]/);
  for (const checked of [false, true]) {
    const label = checked ? selected : staff.everyone;
    const html = renderToStaticMarkup(
      h(FilterChip, { label: name, accessibilityLabel: label, checked, onPress: vi.fn() }),
    );
    expect(html).toContain('>' + name + '<');
    expect(html).toContain('aria-label="' + label + '"');
    const button = { ...chipStyles.button, ...(checked ? chipStyles.selectedButton : {}) };
    for (const style of [button, chipStyles.label]) {
      expect(style).not.toHaveProperty('overflow', 'hidden');
      expect(style).not.toHaveProperty('width');
    }
  }
});

it('hands an open nested page to a replacement tab handler exactly once', () => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  const events: string[] = [];
  const first = (nested: boolean) => events.push('first ' + nested);
  const second = (nested: boolean) => events.push('second ' + nested);
  function Page() {
    useTabPage(true);
    return null;
  }
  function render(setNested: (nested: boolean) => void) {
    act(() =>
      root.render(h(TabPageContext.Provider, { value: { active: true, setNested } }, h(Page))),
    );
  }
  try {
    render(first);
    render(second);
    render(second);
    expect(events).toEqual(['first true', 'first false', 'second true']);
  } finally {
    act(() => root.unmount());
  }
  expect(events).toEqual(['first true', 'first false', 'second true', 'second false']);
});
