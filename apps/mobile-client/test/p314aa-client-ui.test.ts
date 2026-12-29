import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { TextInput, StyleSheet, type TextInputProps } from 'react-native';
import { Button, FieldInput } from '../src/ui';

vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    TextInput: vi.fn((props: TextInputProps) => createElement(native.TextInput, props)),
  };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('exposes loading on the named button without a second unnamed progress bar', () => {
  const html = render(createElement(Button, { label: 'Save', busy: true, onPress: vi.fn() }));
  expect(html).toContain('aria-label="Save"');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('aria-disabled="true"');
  expect(html.match(/<div[^>]*role="progressbar"[^>]*>/)?.[0]).toContain('aria-hidden="true"');
});
it('gives a field a 44 by 44 minimum while preserving its label and error description', () => {
  const html = render(
    createElement(FieldInput, { accessibilityLabel: 'Phone', error: 'Invalid phone' }),
  );
  const errorId = html.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(html).toContain('aria-label="Phone"');
  expect(html).toContain('aria-invalid="true"');
  expect(html).toContain('id="' + errorId + '">! Invalid phone');
  const props = vi.mocked(TextInput).mock.calls.at(-1)?.[0];
  expect(StyleSheet.flatten(props?.style)).toMatchObject({ minHeight: 44, minWidth: 44 });
});
