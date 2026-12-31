import { createElement as h, type ReactNode } from 'react';
import { StyleSheet, Text, type TextProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { choiceLabel, favoriteLabel, filterLabel } from '../src/screens/clientAccessibility';
import { Button, FieldInput } from '../src/ui';

vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    Text: vi.fn((props: TextProps) => h(native.Text, props)),
  };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('does not mark a field invalid or announce punctuation for a blank error', () => {
  const html = render(h(FieldInput, { accessibilityLabel: 'Phone', error: ' \n\u00a0 ' }));
  expect(html).not.toMatch(/aria-invalid="true"|aria-describedby|role="alert"/);
  expect(html).toContain('aria-label="Phone"');
});

it('keeps a long field error linked and wrappable at 320px with double text', () => {
  const error = 'Nieprawidłowynumer'.repeat(6);
  const html = render(h('div', { style: { width: 320 } }, h(FieldInput, { error })));
  const id = html.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(id).toBeTruthy();
  expect(html).toContain('id="' + id + '">! ' + error);
  const text = vi.mocked(Text).mock.lastCall![0];
  const style = StyleSheet.flatten(text.style);
  expect(style).toMatchObject({ overflowWrap: 'anywhere' });
  expect(style?.height).toBeUndefined();
  expect(text.numberOfLines).toBeUndefined();
  expect(text.allowFontScaling).not.toBe(false);
  expect(text.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
});

it('uses only available booking details in the spoken name during a retry', () => {
  const label = choiceLabel('  Ola ', ' \t', undefined, ' 0 zł ');
  expect(label).toBe('Ola, 0 zł');
  const html = render(h(Button, { label: '›', a11yLabel: label, busy: true, onPress: vi.fn() }));
  expect(html).toContain('aria-label="Ola, 0 zł"');
  expect(html).toContain('aria-disabled="true"');
  expect(html).toContain('aria-busy="true"');
  const t = DICTIONARIES.pl;
  expect(favoriteLabel(t, true, ' \u00a0')).toBe(t.favorites.remove);
  expect(filterLabel(t.book.speaksFilter, -1)).toBe(t.book.speaksFilter);
});
