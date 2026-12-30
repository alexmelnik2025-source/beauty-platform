import { expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { WalletTabs, type WalletTab } from '../src/screens/WalletTabs';
import { walletWords } from '../src/screens/walletWords';
import { colors, Pressable } from '../src/ui';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: jest.fn(),
}));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);

function dimensions(fontScale: number) {
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
}

const tabs = ['bonuses', 'vouchers'] as const;

it.each(LOCALES)('renders named, focusable wallet tabs in %s on the web', (locale) => {
  const title = DICTIONARIES[locale].bonuses.tab;
  const words = walletWords[locale];
  for (const selected of tabs) {
    const large = selected === 'vouchers';
    dimensions(large ? 2 : 1);
    const html = renderToStaticMarkup(
      createElement(WalletTabs, {
        locale,
        selected,
        label: large ? '\t \n' : '  ' + title + '  ',
        onSelect: jest.fn(),
      }),
    );
    const group = html.match(/<[^>]+role="tablist"[^>]*>/)?.[0];
    expect(group).toContain(`aria-label="${large ? words.subtitle : title}"`);
    expect(group).toContain(`aria-orientation="${large ? 'vertical' : 'horizontal'}"`);
    const buttons = html.match(/<[^>]+role="tab"[^>]*>/g);
    expect(buttons).toHaveLength(2);
    tabs.forEach((tab, index) => {
      expect(buttons?.[index]).toContain(`aria-label="${words[tab]}"`);
      expect(buttons?.[index]).toContain(`aria-selected="${tab === selected}"`);
      expect(buttons?.[index]).toMatch(/tabindex="0"/i);
      expect(html).toContain(`>${words[tab]}<`);
    });
  }
});

it('keeps the active style under parent control across repeated presses at 320px and 200%', () => {
  dimensions(2);
  const onSelect = jest.fn<(tab: WalletTab) => void>();
  function render(selected: WalletTab) {
    const { props } = WalletTabs({ locale: 'pl', label: 'Portfel', selected, onSelect });
    return tabs.map((tab, index) => {
      const button = props.children[index].props;
      const native = Pressable(button).props;
      const style = StyleSheet.flatten(native.style({ pressed: false }));
      const text = StyleSheet.flatten(button.children.props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
      expect(text.overflowWrap).toBe('anywhere');
      expect(style.backgroundColor === colors.ink).toBe(tab === selected);
      expect(text.color).toBe(tab === selected ? colors.card : colors.ink);
      expect(native.accessibilityState.selected).toBe(tab === selected);
      return native;
    });
  }
  const [, vouchers] = render('bonuses');
  vouchers.onPress();
  vouchers.onPress();
  expect(vouchers.accessibilityState.selected).toBe(false);
  const [bonuses] = render('vouchers');
  bonuses.onPress();
  expect(onSelect.mock.calls).toEqual([['vouchers'], ['vouchers'], ['bonuses']]);
});
