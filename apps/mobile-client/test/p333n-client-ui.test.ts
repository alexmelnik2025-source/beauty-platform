import { createElement as h, type ReactNode } from 'react';
import type { ScrollViewInstance, ViewInstance } from 'react-native';
import { expect, it, vi } from 'vitest';
import { FieldGroup, FormFeedback } from '../src/FormFeedback';
import { revealGroup } from '../src/KeyboardSafe';
import { QrView } from '../src/QrView';
import { Button } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return { ...ui, Button: vi.fn(ui.Button) };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(['', ' \n\t ', '\u00a0'])('clears the cached image and its label for %j', (empty) => {
  const code = (text: string, label: string) => render(h(QrView, { text, label }));
  expect(code('123', 'First')).toContain('<svg');
  expect(code(empty, 'First')).toBe('');
  expect(code('123', 'Second')).toContain('aria-label="Second"');
});

it('links the alert to the input alone and drops blank errors', () => {
  const field = (error: string) =>
    render(
      h(FieldGroup, {
        error,
        errorId: ' phone-error ',
        children: h('input', { 'aria-describedby': error.trim() ? 'phone-error' : undefined }),
      }),
    );
  const html = field('Invalid phone');
  expect(html.match(/aria-describedby="phone-error"/g)).toHaveLength(1);
  expect(html).toMatch(
    /<[^>]+(?=[^>]*id="phone-error")(?=[^>]*role="alert")[^>]*>! Invalid phone</,
  );
  expect(field('  ')).not.toMatch(/phone-error|role="alert"/);
});

it('announces the message and guards a synchronous retry within the same event', async () => {
  const retry = vi.fn<() => void>();
  const html = render(
    h(FormFeedback, { failure: { message: 'Offline', retry }, retryLabel: 'Retry' }),
  );
  expect(html).toMatch(/role="alert"[^>]*>Offline</);
  const press = vi.mocked(Button).mock.lastCall![0].onPress;
  const first = press();
  press();
  expect(retry).toHaveBeenCalledTimes(1);
  await first;
  press();
  expect(retry).toHaveBeenCalledTimes(2);
});

it.each([1, 2])(
  'keeps the input, wrapped error and action above the keyboard at 320px and %ix text',
  (scale) => {
    const width = 320;
    const keyboardTop = 320;
    // Model a narrow form with wrapping instructions above the focused field.
    const lines = Math.ceil((60 * 8 * scale) / (width - 32));
    const inputTop = 120 + lines * 20 * scale;
    const bottom = inputTop + 48 + lines * 20 * scale + 44;
    const field = {
      getBoundingClientRect: () => ({ top: inputTop, bottom: inputTop + 48 }),
    } as ViewInstance;
    const group = {
      contains: (node: ViewInstance) => node === field,
      getBoundingClientRect: () => ({ top: 120, bottom, width }),
    } as unknown as ViewInstance;
    const scrollTo = vi.fn();
    const scroll = {
      scrollTop: 0,
      scrollTo,
      getBoundingClientRect: () => ({ top: 40, bottom: 568, width }),
    } as unknown as ScrollViewInstance;
    revealGroup(group, scroll, keyboardTop, field);
    if (scale === 1) {
      expect(scrollTo).not.toHaveBeenCalled();
      return;
    }
    const y = bottom - keyboardTop + 8;
    expect(scrollTo).toHaveBeenCalledWith({ y, animated: false });
    expect(inputTop - y).toBeGreaterThanOrEqual(48);
  },
);
