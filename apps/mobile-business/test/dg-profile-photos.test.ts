import { describe, expect, it, vi } from 'vitest';
import { ApiError, type StaffList } from '../src/api';
import { OfflineError } from '../src/network';
import { saveLanguages } from '../src/profile';
import { workOutcome } from '../src/salonPhotos';

describe('reconciling a lost portfolio response', () => {
  const work = { id: 'old', caption: 'Fale', serviceName: 'Cut', url: '/old' };
  const added = { ...work, id: 'new' };
  const check = (rows: (typeof work)[], unique = true) =>
    workOutcome([work], rows, work.caption, work.serviceName, unique);
  it('only accepts a new ID with both matching fields', () => {
    expect(check([work])).toBe('missing');
    expect(check([work, { ...added, caption: 'Other' }])).toBe('missing');
    expect(check([{ ...added, serviceName: 'Other' }])).toBe('missing');
    expect(check([added, work])).toBe('saved');
  });
  it('blocks replay for ambiguous services or concurrent matching uploads', () => {
    expect(check([added], false)).toBe('unknown');
    expect(check([{ ...added, serviceName: '' }])).toBe('unknown');
    expect(check([added, { ...added, id: 'third' }])).toBe('unknown');
  });
});

describe('language write verification', () => {
  const offline = new OfflineError();
  const mine = { id: 'me', languages: ['en', 'pl'] } as StaffList[number];
  const save = (staff: () => Promise<StaffList>, error: Error = offline) =>
    saveLanguages(
      {
        staff,
        setStaffLanguages: async () => {
          throw error;
        },
      },
      'org',
      'loc',
      'me',
      ['pl', 'en'],
    );
  it('accepts the same set in a different order', async () => {
    await expect(save(async () => [mine])).resolves.toEqual(mine);
  });
  it('does not accept another profile or a partial change', async () => {
    await expect(
      save(async () => [
        { ...mine, id: 'other' },
        { ...mine, languages: ['pl'] },
      ]),
    ).rejects.toBe(offline);
  });
  it('does not turn a rejected update into success', async () => {
    const staff = vi.fn(async () => [mine]);
    const denied = new ApiError(403, 'Denied');
    await expect(save(staff, denied)).rejects.toBe(denied);
    expect(staff).not.toHaveBeenCalled();
  });
});
