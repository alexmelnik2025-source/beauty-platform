import { describe, expect, it } from 'vitest';
import { displayPhone, normalizePhone } from '../src/phone';
import { phoneIcon } from '../src/phoneIcon';
import { pluralForm } from '../src/plural';

describe('Polish phone numbers', () => {
  it.each([
    [' 600  100 200 ', '+48600100200', '+48 600 100 200'],
    [' +48\u00a0600\u202f100 200 ', '+48600100200', '+48 600 100 200'],
    ['00 48 48 123 45 67', '+48481234567', '+48 481 234 567'],
    ['48 123 45 67', '+48481234567', '+48 481 234 567'],
  ])('round-trips %j through the salon display', (input, saved, displayed) => {
    expect(normalizePhone(input)).toBe(saved);
    expect(displayPhone(saved)).toBe(displayed);
    expect(normalizePhone(displayed, '380')).toBe(saved);
  });

  it.each(['', '+48', '+4860010020', '+486001002000', '+380501234567', '600100200'])(
    'leaves %j unchanged outside the +48 nine-digit format',
    (phone) => {
      expect(displayPhone(phone)).toBe(phone);
    },
  );
});

it('embeds a 60 × 60 PNG for the 20-point handset at 3x', () => {
  const prefix = 'data:image/png;base64,';
  expect(phoneIcon.uri.startsWith(prefix)).toBe(true);
  const png = Buffer.from(phoneIcon.uri.slice(prefix.length), 'base64');
  expect(png.toString('hex', 0, 8)).toBe('89504e470d0a1a0a');
  expect(png.toString('ascii', 12, 16)).toBe('IHDR');
  expect(png.readUInt32BE(16)).toBe(60);
  expect(png.readUInt32BE(20)).toBe(60);
  expect(png.subarray(-12).toString('hex')).toBe('0000000049454e44ae426082');
});

describe('salon count forms', () => {
  it.each([
    [0, 'many', 'many'],
    [1, 'one', 'one'],
    [21, 'one', 'many'],
    [101, 'one', 'many'],
    [111, 'many', 'many'],
    [212, 'many', 'many'],
    [213, 'many', 'many'],
    [214, 'many', 'many'],
    [222, 'few', 'few'],
    [224, 'few', 'few'],
    [225, 'many', 'many'],
  ] as const)('selects the form for ±%i', (count, ukRu, pl) => {
    for (const n of [count, -count]) {
      expect(pluralForm('uk', n)).toBe(ukRu);
      expect(pluralForm('ru', n)).toBe(ukRu);
      expect(pluralForm('pl', n)).toBe(pl);
    }
  });
});
