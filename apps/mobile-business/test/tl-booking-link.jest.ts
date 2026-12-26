import { expect, it } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { shareFeedback } from '../src/screens/bookingLinkLabels';

it.each(LOCALES)('keeps the share outcome and copy instructions distinct in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const feedback = (result: Parameters<typeof shareFeedback>[1]) =>
    shareFeedback(t, result, t.bookingLink.codeCopied, t.bookingLink.failed);
  expect(feedback('copied')).toBe(t.bookingLink.codeCopied);
  expect(feedback('failed')).toContain(t.bookingLink.embedCopy);
  expect(feedback('failed')).toContain(t.error.generic);
  expect(shareFeedback(t, 'failed', t.bookingLink.copied, t.bookingLink.failed)).toBe(
    t.bookingLink.failed,
  );
  expect(
    new Set([feedback('shared'), feedback('cancelled'), feedback('copied'), feedback('failed')])
      .size,
  ).toBe(4);
});
