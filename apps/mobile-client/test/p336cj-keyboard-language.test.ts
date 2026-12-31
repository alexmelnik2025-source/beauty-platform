import { createElement as h, type ReactNode } from 'react';
import type { ScrollViewInstance, ViewInstance } from 'react-native';
import { expect, it, vi } from 'vitest';
import { revealGroup } from '../src/KeyboardSafe';
import { LanguageRow } from '../src/LanguageRow';
import { DICTIONARIES } from '../src/i18n';
import { FormFeedback } from '../src/FormFeedback';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('reveals the error and action even when the input starts below the keyboard', () => {
  // At 320px and 200% wrapped instructions push the field below the visible range 48..252.
  const rect = (top: number, bottom: number) => () => ({ width: 320, top, bottom });
  const field = { getBoundingClientRect: rect(350, 414) } as ViewInstance;
  const group = {
    getBoundingClientRect: rect(100, 510),
    contains: (node: unknown) => node === field,
  } as unknown as ViewInstance;
  const scrollTo = vi.fn();
  const scroll = {
    scrollTop: 0,
    scrollTo,
    getBoundingClientRect: rect(40, 600),
  } as unknown as ScrollViewInstance;
  revealGroup(group, scroll, 260, field);
  expect(scrollTo).toHaveBeenCalledWith({ y: 258, animated: false });
});

it('keeps a localized accessible name when the supplied language label is blank', () => {
  const html = render(h(LanguageRow, { locale: 'uk', label: '  ', onLocale: vi.fn() }));
  expect(html).toContain('aria-label="' + DICTIONARIES.uk.language + '"');
  expect(html).toContain('UA ▾');
});

it('keeps a named retry without announcing an empty server message', () => {
  const html = render(
    h(FormFeedback, {
      failure: { message: ' ', retry: vi.fn() },
      retryLabel: DICTIONARIES.uk.retry,
    }),
  );
  expect(html).not.toContain('role="alert"');
  expect(html).toContain('aria-label="' + DICTIONARIES.uk.retry + '"');
  expect(render(h(FormFeedback, { failure: null, retryLabel: 'Retry' }))).toBe('');
});
