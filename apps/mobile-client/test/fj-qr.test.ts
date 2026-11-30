import { expect, it } from 'vitest';
import { encodeQr as businessQr } from '../../mobile-business/src/qr';
import { encodeQr as clientQr, qrRuns } from '../src/qr';

const prefix = 'https://example.pl/łódź/';
const remaining = 2331 - new TextEncoder().encode(prefix).length;
const link = prefix + 'ą'.repeat(Math.floor(remaining / 2)) + 'x'.repeat(remaining % 2);

it('renders the same maximum-length Polish link in both apps', () => {
  const client = clientQr(link);
  const business = businessQr(link);
  expect(client.version).toBe(40);
  expect(business.size).toBe(client.size);
  expect(qrRuns(client)).toEqual(qrRuns(business));
});

it.each([clientQr, businessQr])('reuses the current matrix and handles overflow', (encode) => {
  const qr = encode(link);
  expect(() => encode(link + 'x')).toThrow(RangeError);
  expect(() => encode('a'.repeat(100000))).toThrow(RangeError);
  expect(encode(link)).toBe(qr);
  const next = encode(prefix);
  expect(next.size).toBeLessThan(qr.size);
  expect(encode(prefix)).toBe(next);
});
