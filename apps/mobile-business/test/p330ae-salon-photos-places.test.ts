import { describe, expect, it } from 'vitest';
import { addressQueries, type SalonAddress } from '../src/placeQueries';
import { photoType, workOutcome } from '../src/salonPhotos';

describe('salon address queries', () => {
  const salon = {
    addressLine: '  ul. Żółta 12Ł / Ś3 ',
    city: ' Łódź ',
    postalCode: ' 90-001 ',
    country: ' Polska ',
  };

  it.each(['12Ł / Ś3', '12Ł, LOK. Ś3'])('keeps Polish letters when simplifying %s', (number) => {
    expect(addressQueries({ ...salon, addressLine: ` ul. Żółta ${number} ` })).toEqual([
      `ul. Żółta ${number}, 90-001 Łódź, Polska`,
      'ul. Żółta 12Ł, 90-001 Łódź, Polska',
    ]);
  });

  it('does not guess a flat from an unfinished suffix or add empty separators', () => {
    expect(
      addressQueries({ ...salon, addressLine: 'Żółta 12/', postalCode: ' ', country: null }),
    ).toEqual(['Żółta 12/, Łódź']);
  });

  it.each([
    { addressLine: '' },
    { addressLine: ' , / ' },
    { city: '\t ' },
    { addressLine: null },
    { city: undefined },
    { city: 42 },
  ])('skips a lookup with invalid required fields %j', (fields) => {
    expect(addressQueries({ ...salon, ...fields } as SalonAddress)).toEqual([]);
  });

  it('keeps the street and city when postal and country data are unusable', () => {
    const address = { ...salon, addressLine: 'Żółta 12', postalCode: null, country: {} };
    expect(addressQueries(address as unknown as SalonAddress)).toEqual(['Żółta 12, Łódź']);
  });
});

describe('salon photo uploads', () => {
  it.each([
    [' IMAGE/WEBP ', 'image/png', 'image/webp'],
    ['image/heic', ' IMAGE/PNG ', 'image/png'],
    ['  ', 'image/webp-extra', 'image/jpeg'],
  ])('chooses a supported type for picker %s and blob %s', (picker, blob, expected) => {
    expect(photoType(picker, blob)).toBe(expected);
  });

  const photo = { id: 'new', caption: 'Łagodne fale', serviceName: 'Cięcie', url: '/new' };
  const check = (rows: (typeof photo)[]) =>
    workOutcome([], rows, photo.caption, photo.serviceName, true);

  it('distinguishes Polish service names even when the captions match', () => {
    const other = { ...photo, id: 'other', serviceName: 'Ciecie' };
    expect(check([other])).toBe('missing');
    expect(check([other, photo])).toBe('saved');
  });

  it.each(['Ciecie', '  '])(
    'leaves conflicting rows for one photo unresolved (%s)',
    (serviceName) => {
      const duplicate = { ...photo, serviceName };
      expect(check([photo, duplicate])).toBe('unknown');
      expect(check([duplicate, photo])).toBe('unknown');
    },
  );
});
