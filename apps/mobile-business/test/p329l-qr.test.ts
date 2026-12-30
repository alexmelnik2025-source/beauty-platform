import { describe, expect, it } from 'vitest';
import { encodeQr, fitsQr, qrRuns } from '../src/qr';
import { staffQrLink } from '../src/share';

describe('salon booking QR links', () => {
  const prefix = staffQrLink('https://example.org/Łódź', { slug: 'studio' }, 'A+B/💈');
  const linkOfSize = (bytes: number) =>
    prefix + 'x'.repeat(bytes - new TextEncoder().encode(prefix).length);

  it('switches from an 8-bit to a 16-bit byte count after version 9-M', () => {
    const link = linkOfSize(180);
    expect(encodeQr(link).version).toBe(9);
    expect(encodeQr(link + 'a').version).toBe(10);
    expect(encodeQr(linkOfSize(213)).version).toBe(10);
    expect(encodeQr(linkOfSize(214)).version).toBe(11);
  });

  it('measures the complete link in bytes and keeps the last valid code after overflow', () => {
    const link = linkOfSize(2331);
    expect(fitsQr(link)).toBe(true);
    const code = encodeQr(link);
    expect(code.version).toBe(40);

    const overflow = link + 'a';
    expect(overflow.length).toBeLessThan(2331);
    expect(fitsQr(overflow)).toBe(false);
    expect(() => encodeQr(overflow)).toThrow(RangeError);
    expect(encodeQr(link)).toBe(code);
  });

  it('redraws a different specialist at the same URL length and restores the original QR', () => {
    const first = encodeQr(prefix + '1');
    const runs = qrRuns(first);
    const second = encodeQr(prefix + '2');
    expect(second.size).toBe(first.size);
    expect(qrRuns(second)).not.toEqual(runs);
    expect(qrRuns(first)).toEqual(runs);
    expect(qrRuns(encodeQr(prefix + '1'))).toEqual(runs);
  });
});
