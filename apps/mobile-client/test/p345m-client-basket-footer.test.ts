import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { basketParts } from '../src/locales/basketParts';
import { BasketFooter } from '../src/screens/market/BasketFooter';

const { view, text, press, screen } = vi.hoisted(() => {
  const children = ({ children }: { children: ReactNode; style: object[] }) => children;
  return {
    screen: { width: 320, fontScale: 2 },
    view: vi.fn(children),
    text: vi.fn(children),
    press: vi.fn(
      (props: { children: ReactNode; style: (state: { pressed: boolean }) => object[] }) =>
        props.children,
    ),
  };
});
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => screen,
  View: view,
  Text: text,
}));
vi.mock('../src/ui', () => ({ colors: {}, Pressable: press }));

beforeEach(() => {
  vi.clearAllMocks();
});

const words = basketParts.ru;

it('shows only the disabled action for a zero-item basket without amounts', () => {
  const label = '0 товаров';
  const html = renderToStaticMarkup(
    createElement(BasketFooter, { label, disabled: true, onPress: vi.fn() }),
  );
  expect(html).toBe(label);
  expect(press.mock.calls[0]?.[0]).toMatchObject({
    accessibilityLabel: label,
    disabled: true,
    accessibilityState: { disabled: true, busy: false },
  });
});

it('keeps the full 99+ action and long total wrappable at 320 px and 200% text', () => {
  const label = words.order + ' (99+ товаров)';
  const total = { label: words.onDelivery, amount: '123 456 789 012 345,67 zł' };
  const onPress = vi.fn();
  const html = renderToStaticMarkup(createElement(BasketFooter, { label, total, onPress }));
  expect(html).toBe(total.label + total.amount + label);
  const button = press.mock.calls[0]![0];
  expect(button).toMatchObject({ accessibilityLabel: label, disabled: false, onPress });
  const buttonStyle = Object.assign({}, ...button.style({ pressed: false }));
  const footer = Object.assign({}, ...view.mock.calls[0]![0].style);
  const available = screen.width - 2 * footer.paddingHorizontal;
  expect(buttonStyle.minWidth ?? 0).toBeLessThanOrEqual(available);
  expect(buttonStyle.width ?? available).toBeLessThanOrEqual(available);
  expect(buttonStyle.height).toBeUndefined();
  expect(buttonStyle.maxHeight).toBeUndefined();

  const row = view.mock.calls.find(([props]) => 'accessible' in props && props.accessible)?.[0];
  expect(row).toMatchObject({
    style: expect.arrayContaining([expect.objectContaining({ flexWrap: 'wrap' })]),
  });
  for (const [props] of text.mock.calls) {
    if ('maxFontSizeMultiplier' in props && props.maxFontSizeMultiplier) {
      expect(props.maxFontSizeMultiplier).toBeGreaterThanOrEqual(screen.fontScale);
    }
    expect(props).not.toHaveProperty('numberOfLines');
    expect(props).not.toHaveProperty('allowFontScaling', false);
  }
});
