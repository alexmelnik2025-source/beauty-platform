import { expect, it } from 'vitest';
import { workOutcome } from '../src/salonPhotos';

it('distinguishes an empty portfolio from a late confirmation of the first upload', () => {
  const photo = { id: 'one', caption: 'Waves', serviceName: 'Cut', url: '/one' };
  const check = (rows: (typeof photo)[]) =>
    workOutcome([], rows, photo.caption, photo.serviceName, true);
  expect(check([])).toBe('missing');
  expect(check([photo, { ...photo }])).toBe('saved');
  expect(check([photo, { ...photo, caption: 'Other' }])).toBe('unknown');
  expect(check([photo, { ...photo, id: '' }])).toBe('unknown');
});
