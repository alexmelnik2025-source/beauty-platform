import { createElement, type ReactNode } from 'react';
import { Pressable, type PressableProps, StyleSheet } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { FormFeedback } from '../src/FormFeedback';
import { en } from '../src/locales/en';
import { Button, Chip, FieldInput } from '../src/ui';

vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...native,
    Platform: { ...native.Platform, OS: 'android' },
    Pressable: vi.fn((props: PressableProps) => createElement(native.Pressable, props)),
  };
});
vi.mock('../src/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('../src/ui')>();
  return { ...ui, Button: vi.fn(ui.Button) };
});

const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => vi.clearAllMocks());

it('allows a single retry until the request settles, then allows a fresh attempt', async () => {
  const pending = Promise.withResolvers<void>();
  const retry = vi.fn(() => pending.promise);
  render(
    createElement(FormFeedback, {
      failure: { message: en.error.network, retry },
      retryLabel: en.retry,
    }),
  );
  const press = vi.mocked(Button).mock.lastCall![0].onPress;
  const first = press();
  press();
  await Promise.resolve();
  press();
  expect(retry).toHaveBeenCalledTimes(1);
  pending.resolve();
  await first;
  await press();
  expect(retry).toHaveBeenCalledTimes(2);
});

it('disables the named retry during a request and omits it for a permanent error', () => {
  const retry = vi.fn();
  const busy = render(
    createElement(FormFeedback, {
      failure: { message: en.error.network, retry },
      retryLabel: en.retry,
      busy: true,
    }),
  );
  expect(busy).toContain('role="alert"');
  expect(busy).toContain(en.error.network);
  expect(busy).toContain('aria-label="' + en.retry + '"');
  expect(busy).toContain('aria-disabled="true"');
  vi.mocked(Button).mock.lastCall![0].onPress();
  expect(retry).not.toHaveBeenCalled();
  const permanent = render(
    createElement(FormFeedback, {
      failure: { message: en.signIn.badCode },
      retryLabel: en.retry,
    }),
  );
  expect(permanent).toContain(en.signIn.badCode);
  expect(permanent).not.toContain('role="button"');
});

it('announces the inline error on Android and keeps its description attached to the input', () => {
  const markup = render(createElement(FieldInput, { error: en.signIn.badCode }));
  const id = markup.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(id).toBeTruthy();
  expect(markup).toContain('id="' + id + '"');
  expect(markup).toContain('role="alert"');
  expect(markup).toContain('aria-live="assertive"');
  expect(markup).toContain(en.signIn.badCode);
});

it('keeps the label in the layout while busy and reserves a full touch target for small controls', () => {
  const label = en.retry;
  for (const control of [
    createElement(Button, { label, busy: true, onPress: vi.fn() }),
    createElement(Button, { label: '‹', kind: 'link', onPress: vi.fn() }),
    createElement(Chip, { label: '1', compact: true, pressed: false, onPress: vi.fn() }),
  ]) {
    const markup = render(control);
    const { style } = vi.mocked(Pressable).mock.lastCall![0];
    const target = StyleSheet.flatten(
      typeof style === 'function' ? style({ pressed: false }) : style,
    );
    expect(target?.minWidth).toBeGreaterThanOrEqual(44);
    expect(target?.minHeight).toBeGreaterThanOrEqual(44);
    if (control.props.label === label) {
      expect(markup).toContain('aria-busy="true"');
      expect(markup).toContain('>' + label + '<');
    }
  }
});
