import { describe, expect, it } from 'vitest';
import { encodeQr, fitsQr, qrRuns } from '../src/qr';
import { bookingLinks, qrLink } from '../src/share';

const base = 'https://salon.example';
const salon = { defaultLocale: 'pl', slug: 'studio' } as const;

describe('salon booking QR', () => {
  // The encoder also accepts plain text. Check URLs where the screen gets its QR input.
  it.each([
    '',
    'https://',
    'https:///studio',
    'https://salon.example:bad',
    'https://salon.example#menu',
  ])('does not offer a QR for an invalid booking base (case %#)', (url) => {
    expect(bookingLinks(url, salon)).toBeNull();
  });

  it.each([undefined, null, '', '  ', '..', 'studio\ud800'])(
    'does not offer a QR for a missing or damaged salon slug (case %#)',
    (slug) => {
      expect(bookingLinks(base, { ...salon, slug })).toBeNull();
    },
  );

  it('counts escaped salon names and recovers after an oversized QR without reusing another salon', () => {
    const previous = bookingLinks(base, salon)!.qr;
    const previousCode = encodeQr(previous);

    // Each four-byte character takes 12 ASCII bytes in the link.
    const name = '💈'.repeat(190);
    const slug = name + 'a'.repeat(2331 - qrLink(base, { slug: name }).length);
    const tooLong = { ...salon, slug: slug + 'a' };
    const overflow = qrLink(base, tooLong);
    expect(overflow).toHaveLength(2332);
    expect(bookingLinks(base, tooLong)).toBeNull();
    expect(fitsQr(overflow)).toBe(false);
    expect(() => encodeQr(overflow)).toThrow(RangeError);
    expect(encodeQr(previous)).toBe(previousCode);

    const link = bookingLinks(base, { ...salon, slug })!.qr;
    expect(link).toBe(base + '/s/' + encodeURIComponent(slug) + '?utm_source=qr');
    expect(fitsQr(link)).toBe(true);
    const code = encodeQr(link);
    expect(code.version).toBe(40);
    expect(encodeQr(link)).toBe(code);
    expect(qrRuns(code)[0]).toEqual({ x: 0, y: 0, length: 7 });
  });
});
