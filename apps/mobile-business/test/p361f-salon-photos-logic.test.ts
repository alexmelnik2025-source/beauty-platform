import { describe, expect, it } from 'vitest';
import { ApiError, type PortfolioPhotos } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { photoType, photosLeft, uploadErrorText, workOutcome } from '../src/salonPhotos';

describe('salon photo limits and file types', () => {
  it('keeps an oversized gallery closed even after one removal', () => {
    expect(photosLeft(10_000)).toBe(0);
    expect(photosLeft(9_999)).toBe(0);
  });

  it('ignores a picker type with a misleading suffix and checks the converted file', () => {
    expect(photoType('image/png.exe', ' IMAGE/WEBP ')).toBe('image/webp');
    expect(photoType('image/png.exe', 'application/pdf')).toBe('image/jpeg');
  });

  it('explains an unsupported file even when the API returns 400 instead of 415', () => {
    const t = DICTIONARIES.pl;
    const rejected = new ApiError(400, 'Bad request', 'UNSUPPORTED_PHOTO');
    expect(uploadErrorText(rejected, t)).toBe(t.salon.photoBadType);
    expect(uploadErrorText(new ApiError(400, 'Bad request'), t)).toBeNull();
  });
});

describe('checking a portfolio after a lost upload response', () => {
  const photo = { id: 'new', caption: 'Waves', serviceName: 'Styling', url: '/new' };
  const outcome = (before: PortfolioPhotos, after: PortfolioPhotos) =>
    workOutcome(before, after, photo.caption, photo.serviceName, true);

  it('blocks a retry of the first photo while a second possible match lacks a service', () => {
    const other = { ...photo, id: 'other', url: '/other' };
    expect(outcome([], [photo, { ...other, serviceName: ' ' }])).toBe('unknown');
    expect(outcome([], [photo, { ...other, serviceName: 'Cut' }])).toBe('saved');
  });

  it('allows a retry after a large portfolio is reordered and recognizes the retried upload at the end', () => {
    const before = Array.from({ length: 1_000 }, (_, i) => ({
      ...photo,
      id: String(i),
      url: '/' + i,
    }));
    const refreshed = [...before].reverse();
    expect(outcome(before, refreshed)).toBe('missing');
    expect(outcome(refreshed, [...refreshed, photo])).toBe('saved');
  });
});
