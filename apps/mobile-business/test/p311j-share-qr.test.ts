import { expect, it, vi } from 'vitest';
import { encodeQr } from '../src/qr';
import { bookingLinks, shareLink } from '../src/share';

const base = 'https://salon.example';
const salon = { defaultLocale: 'pl', slug: 'studio' } as const;

it.each(['.', '..', 'a\ud800', 42])('skips an unusable salon slug %j', (slug) => {
  expect(bookingLinks(base, { ...salon, slug: slug as string })).toBeNull();
});

it('checks the final percent-encoded salon link before rendering a QR', () => {
  const links = bookingLinks(base, { ...salon, slug: 'ł'.repeat(400) });
  expect(links).toBeNull();
});

it.each(['', '  ', '\udc00', 'ł'.repeat(400)])(
  'keeps a bad specialist ID out of the QR view (case %#)',
  (id) => {
    const links = bookingLinks(base, salon)!;
    expect(links.staffQr(id)).toBeFalsy();
    expect(links.staffQr('A')).toBe(links.qr + '&staff=A');
  },
);

it('accepts the last byte of a version 40-M specialist QR including the base path', () => {
  const links = bookingLinks(base + '/ł', salon)!;
  const prefix = links.qr + '&staff=';
  const id = 'a'.repeat(2331 - new TextEncoder().encode(prefix).length);
  expect(encodeQr(links.staffQr(id)).version).toBe(40);
  expect(links.staffQr(id + 'a')).toBeFalsy();
});

it.each(['https://sa\nlon.example/s/a', 'https://salon.example\\s\\a'])(
  'does not copy a URL silently repaired by the browser (%j)',
  async (url) => {
    const copy = vi.fn();
    expect(await shareLink({ url, message: url, title: 'Salon' }, { copy })).toBe('failed');
    expect(copy).not.toHaveBeenCalled();
  },
);

it.each(['https://', base + '?preview', base + '#top', base + '/bad path'])(
  'skips an invalid booking base %j',
  (web) => {
    expect(bookingLinks(web, salon)).toBeNull();
  },
);
