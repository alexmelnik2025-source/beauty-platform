import { expect, it } from 'vitest';
import { encodeQr, qrRuns, utf8, type QrRun } from '../src/qr';

it('crosses the version 2-M limit when a Polish and Cyrillic link grows past 26 bytes', () => {
  const link = 'http://a.pl/Łódź/Яна';
  const bytes = new TextEncoder().encode(link);
  expect(bytes.length).toBe(26);
  expect(utf8(link)).toEqual(Array.from(bytes));
  expect(encodeQr(link)).toMatchObject({ version: 2, size: 25 });
  expect(encodeQr(link + '/')).toMatchObject({ version: 3, size: 29 });
});

it.each([
  { name: 'empty', link: '', size: 21 },
  { name: 'long', link: 'https://example.pl/' + 'żя'.repeat(575), size: 177 },
])('returns maximal dark runs in row order for the $name link', ({ link, size }) => {
  const qr = encodeQr(link);
  expect(qr.size).toBe(size);

  const expected: QrRun[] = [];
  for (let y = 0; y < size; y++) {
    const row = Array.from({ length: size }, (_, x) => (qr.isDark(x, y) ? '#' : '.')).join('');
    for (const match of row.matchAll(/#+/g)) {
      expected.push({ x: match.index, y, length: match[0].length });
    }
  }
  expect(qrRuns(qr)).toEqual(expected);
});
