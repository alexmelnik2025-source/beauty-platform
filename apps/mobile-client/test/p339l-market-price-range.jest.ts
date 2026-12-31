import { expect, it, jest } from '@jest/globals';
import { Children, createElement as h, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { Platform } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { emptyMarketSelection } from '../src/shop';
import { marketWords } from '../src/screens/marketWords';
import { FilterScreen } from '../src/screens/market/FilterScreen';
import { PriceRange } from '../src/screens/market/PriceRange';

type Input = { onChange: (event: { target: { value: string } }) => void };
type Control = {
  children?: ReactNode;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityValue?: { now: number; text: string };
  style?: { maxWidth?: string };
  label?: string;
  onPress?: () => void;
};
const inputs: Input[] = [];
const thumbs: Control[] = [];
const buttons = new Map<string, Control>();
function mockView(props: Control) {
  if (props.accessibilityRole === 'adjustable') thumbs.push(props);
  if (props.label) buttons.set(props.label, props);
  Children.forEach(props.children, (child) => {
    if (isValidElement<Input>(child) && child.type === 'input') inputs.push(child.props);
  });
  return props.children ?? null;
}
jest.mock('../src/ui', () => ({ colors: {}, Button: mockView, Heading: mockView }));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: unknown) => s },
  View: mockView,
  ScrollView: mockView,
  Switch: mockView,
  Text: (p: Control) =>
    h(
      'span',
      { role: p.accessibilityRole, style: Array.isArray(p.style) ? undefined : p.style },
      p.children,
    ),
}));
const range = { min: 0, max: 500, currency: 'PLN' };
const selection = { ...emptyMarketSelection, ...range, available: true };
const words = marketWords.ru;
const props = {
  locale: 'ru' as const,
  t: DICTIONARIES.ru,
  range,
  selection,
  onBack: jest.fn(),
  count: () => 0,
};

it('warns about crossed prices while counting and applying the same corrected draft once', () => {
  const count = jest.fn(() => 0);
  const onChange = jest.fn();
  const html = render(
    h(FilterScreen, { ...props, selection: { ...selection, min: 350, max: 125 }, count, onChange }),
  );
  const corrected = { ...selection, min: 125, max: 125 };
  expect(count).toHaveBeenCalledWith(corrected);
  expect(html).toContain('role="alert"');
  expect(html).toContain('aria-invalid="true"');
  const apply = buttons.get(words.apply)!.onPress!;
  apply();
  apply();
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(corrected);
});

it('clears explicit endpoints even when the thumb position does not change', () => {
  inputs.length = 0;
  const onChange = jest.fn();
  render(h(PriceRange, { ...props, onChange }));
  inputs[0]!.onChange({ target: { value: '' } });
  inputs[1]!.onChange({ target: { value: '' } });
  expect(onChange).toHaveBeenNthCalledWith(1, { ...selection, min: undefined });
  expect(onChange).toHaveBeenNthCalledWith(2, { ...selection, max: undefined });
});

it('drops hidden prices when the range is incomplete', () => {
  const count = jest.fn(() => 0);
  const html = render(
    h(FilterScreen, { ...props, range: { ...range, max: NaN }, count, onChange: jest.fn() }),
  );
  expect(html).not.toContain('type="range"');
  expect(count).toHaveBeenCalledWith({
    ...selection,
    min: undefined,
    max: undefined,
    currency: undefined,
  });
});

it('keeps both open prices labelled and within the available width at large text', () => {
  const original = Platform.OS;
  try {
    Object.assign(Platform, { OS: 'ios' });
    const html = render(
      h(PriceRange, { ...props, selection: emptyMarketSelection, onChange: jest.fn() }),
    );
    expect(thumbs.map((t) => t.accessibilityLabel)).toEqual([
      words.price + ' ' + words.min,
      words.price + ' ' + words.max,
    ]);
    expect(thumbs.map((t) => t.accessibilityValue?.now)).toEqual([0, 500]);
    expect(thumbs.map((t) => t.accessibilityValue?.text)).toEqual(['0 zł', '5 zł']);
    expect(html.match(/max-width:100%/g)).toHaveLength(2);
  } finally {
    Object.assign(Platform, { OS: original });
  }
});
