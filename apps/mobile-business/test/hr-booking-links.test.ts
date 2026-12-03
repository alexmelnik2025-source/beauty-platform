import { expect, it } from 'vitest';
import { bookingLinks } from '../src/share';

const base = 'https://salon.example/';

it.each([{}, { slug: null }, { slug: '' }, { slug: ' \t ' }])(
  'has no booking, QR or embed destination for %j',
  (location) => {
    expect(bookingLinks(base, { defaultLocale: 'pl', ...location })).toBeNull();
  },
);

it('uses the same salon for all booking and sharing destinations', () => {
  const links = bookingLinks(base, { defaultLocale: 'uk', slug: ' łódź ' });
  const slug = encodeURIComponent('łódź');
  expect(links?.booking).toBe(base + 'uk/b/' + slug);
  expect(links?.short).toBe(base + 's/' + slug);
  expect(links?.qr).toBe(links?.short + '?utm_source=qr');
  expect(links?.staffQr('A & B')).toBe(links?.qr + '&staff=A%20%26%20B');
  expect(links?.embed).toContain('data-salon="łódź" data-lang="uk"');
});
