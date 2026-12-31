import { describe, expect, it } from 'vitest';
import { encodeQr, fitsQr, utf8 } from '../src/qr';

describe('Unicode booking links', () => {
  const prefix = 'https://example.pl/Łódź/Київ/💇🏽‍♀️?name=';
  const encoder = new TextEncoder();
  const base = prefix + 'x'.repeat(2331 - encoder.encode(prefix).length - 4);
  const link = base + '💈';
  const overflow = base + '界é';

  it('encodes the final emoji in the last four available bytes', () => {
    const bytes = encoder.encode(link);
    expect(bytes.length).toBe(2331);
    expect(utf8(link)).toEqual(Array.from(bytes));
    expect(fitsQr(link)).toBe(true);
    expect(encodeQr(link)).toMatchObject({ version: 40, size: 177 });
  });

  it('rejects 2332 bytes even with the same UTF-16 length', () => {
    expect(overflow.length).toBe(link.length);
    expect(encoder.encode(overflow).length).toBe(2332);
    expect(fitsQr(overflow)).toBe(false);
    expect(() => encodeQr(overflow)).toThrow(RangeError);
  });

  it('does not silently encode just the first character of an array entry', () => {
    const invalid = [overflow] as unknown as string;
    expect(fitsQr(invalid)).toBe(false);
    expect(() => encodeQr(invalid)).toThrow(TypeError);
    expect(() => utf8(invalid)).toThrow(TypeError);
  });
});
