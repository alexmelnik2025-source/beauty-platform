import { createElement, Fragment, type EffectCallback, type ReactNode } from 'react';
import { StyleSheet, type TextProps, type TextInputProps } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api';
import { errorText } from '../src/errors';
import { FieldError, FormField } from '../src/formFields';
import { DICTIONARIES, LOCALES } from '../src/i18n';

const { effects, focus, platform, announce, renderLabel, renderInput } = vi.hoisted(() => ({
  effects: [] as EffectCallback[],
  focus: vi.fn(),
  platform: { OS: 'web' },
  announce: vi.fn(),
  renderLabel: vi.fn<(props: TextProps) => void>(),
  renderInput: vi.fn<(props: TextInputProps) => void>(),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: EffectCallback) => {
    effects.push(effect);
  },
}));
vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    Platform: {
      ...web.Platform,
      get OS() {
        return platform.OS;
      },
    },
    AccessibilityInfo: { announceForAccessibilityWithOptions: announce },
    Text: (props: TextProps) => {
      renderLabel(props);
      return createElement(web.Text, props);
    },
    TextInput: ({
      ref,
      ...props
    }: TextInputProps & {
      ref: { current: { focus(): void } | null };
    }) => {
      renderInput(props);
      ref.current = { focus: () => focus(props.accessibilityLabel) };
      return createElement(web.TextInput, props);
    },
  };
});

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => {
  platform.OS = 'web';
  effects.length = 0;
  vi.clearAllMocks();
});

it('links each alert to its own input alongside the existing description', () => {
  const field = (error?: string) =>
    createElement(FormField, { error, 'aria-describedby': 'help', accessibilityLabel: 'Name' });
  const html = renderToStaticMarkup(
    createElement(Fragment, null, field('First'), field('Second'), field()),
  );
  const alerts = [...html.matchAll(/<[^>]*role="alert"[^>]*>/g)].map(
    ([tag]) => tag.match(/id="([^"]+)"/)![1],
  );
  expect(alerts).toHaveLength(2);
  expect(new Set(alerts).size).toBe(2);
  const fields = html.match(/<input\b[^>]*>/g)!;
  alerts.forEach((id, i) => {
    expect(fields[i]).toContain(`aria-describedby="help ${id}"`);
    expect(fields[i]).toContain('aria-invalid="true"');
  });
  expect(fields[2]).toContain('aria-describedby="help"');
  expect(fields[2]).not.toContain('aria-invalid="true"');
});

it('focuses just the first editable invalid sibling after a validation pass', async () => {
  const field = (label: string, error?: string, editable = true) =>
    createElement(FormField, { accessibilityLabel: label, error, editable });
  renderToStaticMarkup(
    createElement(
      Fragment,
      null,
      field('Valid'),
      field('Read only', 'Error', false),
      field('First', 'Error'),
      field('Second', 'Error'),
    ),
  );
  effects.forEach((effect) => effect());
  await Promise.resolve();
  expect(focus.mock.calls).toEqual([['First']]);
});

it('cancels a pending focus when the field is removed before the commit settles', async () => {
  renderToStaticMarkup(createElement(FormField, { error: 'Error' }));
  for (const effect of effects) {
    const cleanup = effect();
    if (cleanup) cleanup();
  }
  await Promise.resolve();
  expect(focus).not.toHaveBeenCalled();
});

it('allows 130% system text and wraps the complete inline error', () => {
  renderToStaticMarkup(createElement(FormField, { error: DICTIONARIES.uk.signIn.badContact }));
  const [label] = renderLabel.mock.calls[0]!;
  const [input] = renderInput.mock.calls[0]!;
  for (const props of [input, label]) {
    expect(props.allowFontScaling).not.toBe(false);
    expect(props.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(1.3);
    const style = StyleSheet.flatten(props.style);
    expect(style?.height).toBeUndefined();
    expect(style?.maxHeight).toBeUndefined();
  }
  expect(label.numberOfLines).toBeUndefined();
});

it('announces the localized message to VoiceOver and marks the Android live region', () => {
  const message = DICTIONARIES.ru.newVisit.badPhone;
  platform.OS = 'ios';
  renderToStaticMarkup(createElement(FieldError, { message }));
  effects.forEach((effect) => effect());
  expect(announce.mock.calls).toEqual([[message, { queue: true }]]);
  platform.OS = 'android';
  const android = renderToStaticMarkup(createElement(FieldError, { message }));
  expect(android).toContain('aria-live="polite"');
  expect(android).toContain(message);
});

it.each(LOCALES)('renders translated server errors next to the field in %s', (locale) => {
  const t = DICTIONARIES[locale];
  for (const [code, detail, expected] of [
    ['INVALID_CODE', 'code', t.signIn.badCode],
    ['CODE_EXPIRED', 'code', t.signIn.badCode],
    ['CODE_NOT_SENT', 'code', t.signIn.badCode],
    ['NO_INVITATION', 'email', t.signIn.noInvitation],
    ['TOO_MANY_ATTEMPTS', 'code', t.error.tooMany],
    ['CUSTOMER_PHONE_EXISTS', 'phone', t.clientCard.phoneExists],
    ['CUSTOMER_EMAIL_EXISTS', 'email', t.clientCard.emailExists],
    ['VALIDATION_ERROR', 'customer.email', t.newVisit.badEmail],
    ['VALIDATION_ERROR', 'phone', t.newVisit.badPhone],
    ['VALIDATION_ERROR', 'customer.name', t.newVisit.badName],
    ['SLOT_TAKEN', 'start', t.newVisit.problem.taken],
    ['OUTSIDE_WORKING_HOURS', 'start', t.newVisit.problem.outsideHours],
    ['VALIDATION_ERROR', 'unrelated', t.error.generic],
    ['UNKNOWN', 'email', t.error.generic],
  ] as const) {
    const error = new ApiError(400, 'Internal detail', code, [
      { path: detail, message: 'Internal detail' },
    ]);
    const message = errorText(error, t);
    expect(message).toBe(expected);
    const html = renderToStaticMarkup(createElement(FormField, { error: message }));
    expect(html).toContain('role="alert"');
    expect(html).toContain(renderToStaticMarkup(expected));
    expect(html).not.toContain('Internal detail');
  }
});
