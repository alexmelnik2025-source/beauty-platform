import { createElement as h, type ReactNode } from 'react';
import { StyleSheet, type TextProps, type TextInputProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { errorText } from '../src/errors';
import { FormField } from '../src/formFields';
import { DICTIONARIES, LOCALES } from '../src/i18n';

let field: TextInputProps;
let alert: TextProps;
vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    TextInput: (props: TextInputProps) => {
      field = props;
      return h(web.TextInput, props);
    },
    Text: (props: TextProps) => {
      alert = props;
      return h(web.Text, props);
    },
  };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('keeps the first actionable validation message in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const validation = (...paths: string[]) =>
    new ApiError(
      400,
      'internal',
      'VALIDATION_ERROR',
      paths.map((path) => ({ path, message: 'internal' })),
    );
  expect(errorText(validation(), t)).toBe(t.error.generic);
  expect(errorText(validation('', 'version'), t)).toBe(t.error.generic);
  expect(errorText(validation('', 'customer.phone', 'email'), t)).toBe(t.newVisit.badPhone);
  expect(errorText(validation('version', 'email', 'customer.name'), t)).toBe(t.newVisit.badEmail);
});

it.each(LOCALES)('keeps the label, hint and full inline error at 200% in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const error = errorText(new ApiError(409, 'internal', 'CUSTOMER_EMAIL_EXISTS'), t);
  const props = { accessibilityLabel: 'E-mail', accessibilityHint: 'name@example.org' };
  const html = render(h('div', { style: { width: 320 } }, h(FormField, { ...props, error })));
  expect(html).toContain('aria-label="E-mail"');
  expect(field.accessibilityHint).toBe(props.accessibilityHint + '. ' + t.clientCard.emailExists);
  expect(html).toContain('aria-describedby="' + alert.nativeID + '"');
  expect(html).toContain('role="alert"');
  expect(html).toContain('! ' + render(t.clientCard.emailExists));
  expect(alert.numberOfLines).toBeUndefined();
  for (const node of [field, alert]) {
    expect(node.allowFontScaling).not.toBe(false);
    expect(node.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
    const style = StyleSheet.flatten(node.style);
    expect(style?.height).toBeUndefined();
    expect(style?.maxHeight).toBeUndefined();
  }
  const clean = render(h(FormField, props));
  expect(clean).not.toContain('role="alert"');
  expect(clean).not.toContain('aria-describedby');
  expect(field.accessibilityHint).toBe(props.accessibilityHint);
});
