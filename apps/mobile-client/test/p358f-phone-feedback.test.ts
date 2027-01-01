import { createElement as h, type ReactNode } from 'react';
import type { ScrollViewInstance, ViewInstance } from 'react-native';
import { expect, it, vi } from 'vitest';
import { FieldGroup, FormFeedback } from '../src/FormFeedback';
import { revealGroup } from '../src/KeyboardSafe';
import { pl } from '../src/locales/pl';
import { dialForTimeZone, normalizePhone } from '../src/phone';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('distinguishes a Polish area code of 48 from the country code when pasting a contact', () => {
  const warsaw = dialForTimeZone('Europe/Warsaw');
  const local = normalizePhone('48 321 45 67', warsaw);
  expect(local).toBe('+48483214567');
  expect(normalizePhone('48 48 321 45 67', warsaw)).toBe(local);
  expect(normalizePhone(' +\u202f48 48 321 45 67 ', dialForTimeZone('Europe/Kyiv'))).toBe(local);
});

it.each(['', ' \t\u00a0', ' + 0 48 600 100 200 '])(
  'shows the phone alert below the empty or invalid field (%j) until a foreign number is pasted',
  (input) => {
    function form(value: string) {
      const phone = normalizePhone(value);
      return render(
        h(
          'form',
          null,
          h(FormFeedback, { failure: null, retryLabel: pl.retry }),
          h(FieldGroup, {
            error: phone ? undefined : pl.book.badPhone,
            children: h('input', { type: 'tel', defaultValue: phone }),
          }),
          h('input', { type: 'email' }),
        ),
      );
    }
    const invalid = form(input);
    expect(invalid).toContain('type="tel" value=""');
    expect(invalid.match(/role="alert"/g)).toHaveLength(1);
    const id = invalid.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(invalid).toContain('id="' + id + '"');
    const message = invalid.indexOf('! ' + pl.book.badPhone);
    expect(message).toBeGreaterThan(invalid.indexOf('type="tel"'));
    expect(message).toBeLessThan(invalid.indexOf('type="email"'));

    const corrected = form(' + \u00a0380 67 123 45 67 ');
    expect(corrected).toContain('value="+380671234567"');
    expect(corrected).not.toMatch(/role="alert"|aria-describedby/);
  },
);

it('scrolls only when the inline phone error wraps at 200% with the keyboard already open', () => {
  let offset = 60;
  let errorHeight = 0;
  const field = {
    getBoundingClientRect: () => ({ top: 260 - offset, bottom: 324 - offset }),
  } as ViewInstance;
  const group = {
    contains: (node: unknown) => node === field,
    getBoundingClientRect: () => ({ top: 256 - offset, bottom: 328 + errorHeight - offset }),
  } as unknown as ViewInstance;
  const scrollTo = vi.fn(({ y }: { y: number }) => {
    offset = y;
  });
  const scroll = {
    get scrollTop() {
      return offset;
    },
    getBoundingClientRect: () => ({ top: 40, bottom: 568 }),
    scrollTo,
  } as unknown as ScrollViewInstance;
  const layout = () => revealGroup(group, scroll, 320, field);
  layout();
  expect(scrollTo).not.toHaveBeenCalled();

  // Three lines at double the usual 20 px line height, plus the gap below the input.
  errorHeight = 3 * 40 + 4;
  layout();
  expect(group.getBoundingClientRect().bottom).toBe(312);
  expect(field.getBoundingClientRect().top).toBeGreaterThanOrEqual(48);
  layout();
  errorHeight = 0;
  layout();
  expect(scrollTo).toHaveBeenCalledTimes(1);
});
