import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { SalonRating } from '../src/OpenNow';
import { oneDecimal } from '../src/salonReviews';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(element: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('names the score, scale and review count in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const render = (rating: number | null, reviewCount: number) =>
    renderToStaticMarkup(
      createElement(SalonRating, {
        salon: { rating, reviewCount },
        locale,
        t,
        style: {},
      }),
    );
  const score = oneDecimal(4.5, locale);
  const label = `${t.review.rating}: ${fill(t.review.outOf, { n: score })}, ${t.salonReviews.title}: 17`;
  const markup = render(4.5, 17);
  expect(markup).toContain('role="img"');
  expect(markup).toContain(`aria-label="${label}"`);
  expect(markup).toContain(fill(t.catalog.rating, { rating: score, n: '17' }));
  expect(render(null, 0)).toBe('');
  expect(render(4.5, 0)).toBe('');
});
