import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { basketParts } from '../src/locales/basketParts';
import { BasketFooter, TimeRow } from '../src/screens/market/BasketFooter';
import { PartCard, type PartLine } from '../src/screens/market/BasketParts';
import { cartText, marketText } from '../src/shop';

const press = vi.fn();
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: { children: ReactNode }) => {
    press(props);
    return props.children;
  },
}));
vi.mock('../src/clientMarket', () => ({}));
vi.mock('../src/screens/PickupTime', () => ({}));
vi.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));

beforeEach(() => {
  press.mockClear();
});
const words = basketParts.ru;
const line: PartLine = {
  id: 'oil',
  name: 'Oil',
  details: '',
  photoId: null,
  quantity: 1,
  price: '12 zł',
  onChange: vi.fn(),
};
function card(item: PartLine) {
  return renderToStaticMarkup(
    createElement(PartCard, {
      locale: 'ru',
      salon: 'Salon',
      address: '',
      busy: false,
      lines: [item],
      due: '12 zł',
    }),
  );
}

it('reads a product without a catalog link as content and keeps both quantity actions', () => {
  const html = card(line);
  expect(html).toContain('Oil12 zł');
  expect(html).toContain(words.due + '12 zł');
  expect(press.mock.calls.map(([p]) => p.accessibilityLabel)).toEqual([
    marketText.ru.remove + ': Oil, Salon',
    cartText.ru.increase + ': Oil, Salon',
  ]);
});

it('exposes the upper limit to screen readers and applies rapid decrements to the latest count', () => {
  const counts = [999];
  card({
    ...line,
    quantity: 999,
    onOpen: vi.fn(),
    onChange: (next) => counts.push(next(counts.at(-1)!)),
  });
  const less = press.mock.calls[1]![0];
  const more = press.mock.calls[2]![0];
  expect(more.disabled).toBe(true);
  expect(more.accessibilityState).toMatchObject({ disabled: true });
  less.onPress();
  less.onPress();
  expect(counts).toEqual([999, 998, 997]);
});

it('offers a choice for an empty pickup value and names the salon', () => {
  renderToStaticMarkup(
    createElement(TimeRow, {
      locale: 'ru',
      salon: 'Salon',
      value: '',
      expanded: true,
      disabled: false,
      onPress: vi.fn(),
    }),
  );
  expect(press.mock.calls[0]![0]).toMatchObject({
    accessibilityLabel: [words.when, words.choose, 'Salon'].join(', '),
    accessibilityState: { expanded: true, disabled: false },
  });
});

it('announces the busy order button as disabled while keeping the supplied amounts', () => {
  const html = renderToStaticMarkup(
    createElement(BasketFooter, {
      label: words.order,
      busy: true,
      onPress: vi.fn(),
      delivery: { label: 'Delivery', amount: '3 zł' },
      total: { label: words.total, amount: '15 zł' },
    }),
  );
  expect(html).toContain('Delivery3 zł' + words.total + '15 zł');
  expect(press.mock.calls[0]![0]).toMatchObject({
    disabled: true,
    accessibilityState: { busy: true, disabled: true },
  });
});
