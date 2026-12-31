import { createElement as h, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { FieldGroup, FormFeedback } from '../src/FormFeedback';
import { en } from '../src/locales/en';

vi.mock('react-native', async () => {
  const native = await vi.importActual<typeof import('react-native')>('react-native-web');
  return { ...native, Platform: { ...native.Platform, OS: 'android' } };
});

const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function alerts(markup: string) {
  return Array.from(markup.matchAll(/<[^>]*role="alert"[^>]*>([^<]*)</g), ([tag, message]) => {
    expect(tag).toContain('aria-live="assertive"');
    return message;
  });
}

it.each(['', ' \n\t ', '\u00a0'])(
  'renders nothing for a blank failure %j without a usable retry',
  (message) => {
    expect(render(h(FormFeedback, { failure: { message }, retryLabel: en.retry }))).toBe('');
    expect(
      render(h(FormFeedback, { failure: { message, retry: vi.fn() }, retryLabel: '  ' })),
    ).toBe('');
  },
);

it('keeps a single alert when the retry label is blank', () => {
  const markup = render(
    h(FormFeedback, {
      failure: { message: en.error.network, retry: vi.fn() },
      retryLabel: ' \t ',
    }),
  );
  expect(alerts(markup)).toEqual([en.error.network]);
  expect(markup).not.toContain('role="button"');
});

it('announces form and field errors separately in reading order and skips valid fields', () => {
  const markup = render(
    h(
      'form',
      null,
      h(FormFeedback, { failure: { message: en.error.tooMany }, retryLabel: en.retry }),
      h(FieldGroup, { children: h('input') }),
      h(FieldGroup, { error: en.signIn.badCode, children: h('input') }),
    ),
  );
  expect(alerts(markup)).toEqual([en.error.tooMany, `! ${en.signIn.badCode}`]);
});

it('preserves the full multiline message in one alert with a separate retry button', () => {
  const message = [en.error.network, ...Array(12).fill(en.error.payFirst), en.error.generic].join(
    '\n',
  );
  const markup = render(
    h(FormFeedback, { failure: { message, retry: vi.fn() }, retryLabel: en.retry }),
  );
  expect(alerts(markup)).toEqual([message]);
  expect(markup).toContain('aria-label="' + en.retry + '"');
});
