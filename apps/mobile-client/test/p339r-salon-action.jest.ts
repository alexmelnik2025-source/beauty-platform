import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SalonAction } from '../src/screens/SalonAction';
import { pl } from '../src/locales/pl';

const mockButton = jest.fn((props: { children: ReactNode; onPress: () => void }) => props.children);
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: Parameters<typeof mockButton>[0]) => mockButton(props),
}));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  View: 'div',
  Text: ({ children, numberOfLines }: { children: ReactNode; numberOfLines?: number }) =>
    createElement('span', { 'data-lines': numberOfLines }, children),
}));

it('shows the available label without an empty description at 320px and 200% text', () => {
  const label = pl.shop.title;
  const html = renderToStaticMarkup(
    createElement(SalonAction, {
      icon: 'bag',
      title: ' ',
      label,
      hint: ' ',
      expanded: false,
      onPress: jest.fn(),
    }),
  );
  expect(html).toContain(label);
  expect(mockButton.mock.calls.at(-1)![0]).toMatchObject({
    accessibilityLabel: label,
    'aria-expanded': false,
  });
  expect(mockButton.mock.calls.at(-1)![0]).not.toHaveProperty(
    'aria-describedby',
    expect.any(String),
  );
});

it('keeps long share text unrestricted and ignores the second tap at 320px and 200% text', () => {
  const onPress = jest.fn();
  const title = pl.salon.share;
  const hint = pl.salon.shareHint.repeat(4);
  const html = renderToStaticMarkup(
    createElement(SalonAction, { icon: 'share', title, hint, onPress }),
  );
  expect(html).toContain(hint);
  expect(html).not.toContain('data-lines');
  expect(html).not.toContain('↗');
  const button = mockButton.mock.calls.at(-1)![0];
  expect(button).toMatchObject({
    role: 'button',
    accessibilityLabel: title,
    accessibilityHint: hint,
  });
  button.onPress();
  button.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});
