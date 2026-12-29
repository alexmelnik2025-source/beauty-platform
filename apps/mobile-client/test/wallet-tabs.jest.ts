import { expect, it, jest } from '@jest/globals';
import { useWindowDimensions } from 'react-native';
import { WalletTabs, type WalletTab } from '../src/screens/WalletTabs';
import { walletWords } from '../src/screens/walletWords';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: jest.fn(),
}));
jest.mock('../src/ui', () => ({ Pressable: 'Pressable', colors: {} }));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);

function dimensions(fontScale: number) {
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
}

const translations = {
  pl: ['Bonusy', 'Karty podarunkowe'],
  en: ['Bonuses', 'Vouchers'],
  uk: ['Бонуси', 'Сертифікати'],
  ru: ['Бонусы', 'Сертификаты'],
} as const;

for (const locale of Object.keys(translations) as (keyof typeof translations)[]) {
  it(`exposes the controlled wallet selection in ${locale}`, () => {
    dimensions(1);
    const onSelect = jest.fn();
    for (const selected of ['bonuses', 'vouchers'] as const) {
      const { props } = WalletTabs({ locale, label: 'Wallet', selected, onSelect });
      expect(props).toMatchObject({
        role: 'tablist',
        'aria-label': 'Wallet',
        'aria-orientation': 'horizontal',
      });
      expect(props.children).toHaveLength(2);
      (['bonuses', 'vouchers'] as WalletTab[]).forEach((tab, index) => {
        const button = props.children[index].props;
        const label = translations[locale][index];
        expect(button).toMatchObject({
          accessibilityRole: 'tab',
          accessibilityLabel: label,
          accessibilityState: { selected: tab === selected },
          'aria-selected': tab === selected,
        });
        expect(button.children.props.children).toBe(label);
        button.onPress();
        expect(onSelect).toHaveBeenLastCalledWith(tab);
      });
    }
    expect(onSelect).toHaveBeenCalledTimes(4);
  });

  it(`stacks full labels at 320px with large text and names an unlabelled group in ${locale}`, () => {
    dimensions(2);
    for (const label of ['', '   ']) {
      const { props } = WalletTabs({ locale, label, selected: 'vouchers', onSelect: jest.fn() });
      expect(props['aria-label']).toBe(walletWords[locale].subtitle);
      expect(props['aria-label']).toMatch(/\S/);
      expect(props['aria-orientation']).toBe('vertical');
      expect(Object.assign({}, ...props.style).flexDirection).toBe('column');
      for (const { props: button } of props.children) {
        expect(Object.assign({}, ...button.style).flex).toBeUndefined();
        const text = button.children.props;
        expect(text.numberOfLines).toBeUndefined();
        expect(text.allowFontScaling).not.toBe(false);
        expect(Object.assign({}, ...text.style).maxWidth).toBe('100%');
      }
    }
  });
}
