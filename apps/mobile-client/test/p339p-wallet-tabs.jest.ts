import { expect, it, jest } from '@jest/globals';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { WalletTabs } from '../src/screens/WalletTabs';
import { walletWords } from '../src/screens/walletWords';
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: jest.fn(),
}));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);

it('keeps the Polish tab list named and fully readable at 320px and 200% with a malformed title', () => {
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  const { props } = WalletTabs({
    locale: 'pl',
    label: 42 as unknown as string,
    selected: 'vouchers',
    onSelect: jest.fn(),
  });
  expect(props['aria-label']).toBe(walletWords.pl.subtitle);
  expect(StyleSheet.flatten(props.style).flexDirection).toBe('column');
  const tab = props.children[1].props;
  expect(tab.accessibilityLabel).toBe(walletWords.pl.vouchers);
  expect(tab.accessibilityState.selected).toBe(true);
  expect(tab.children.props.numberOfLines).toBeUndefined();
  expect(StyleSheet.flatten(tab.children.props.style).overflowWrap).toBe('anywhere');
});
