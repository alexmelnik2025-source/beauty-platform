import { expect, it, vi } from 'vitest';
import { ApiError, type SellerProfile, type StaffList } from '../src/api';
import { saveLanguages, selectedLanguages, toggleLanguageEdit } from '../src/profile';
import {
  readSellerProfile,
  sellerFields,
  sellerSubmission,
  submitSellerProfile,
} from '../src/screens/sellerProfile';
import { appliedProfileChange, profileChanges, profileForm } from '../src/staffProfile';

const empty: StaffList[number] = {
  id: 'me',
  locationId: 'loc',
  userId: null,
  displayName: '',
  photoUrl: null,
  bio: null,
  languages: [],
  specialties: [],
  skills: [],
  handle: 'me',
  customSpecialty: null,
  serviceIds: [],
  active: false,
  sortOrder: 0,
  version: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

it('retries only the service assignment when the name reached the photo-less profile', () => {
  const draft = profileForm(empty);
  draft.serviceIds.push('cut');
  expect(profileChanges(empty, draft)).toEqual({ problem: 'noName' });

  const prefix = 'Ł'.repeat(79);
  draft.displayName = '  ' + prefix + 'a  ';
  const pending = profileChanges(empty, draft);
  expect(pending).toEqual({ change: { displayName: prefix + 'a' }, serviceIds: ['cut'] });
  if ('problem' in pending || !pending.change) throw new Error('Expected a name change');

  const saved = { ...empty, displayName: prefix + 'a', version: 2 };
  expect(appliedProfileChange({ ...saved, displayName: prefix + 'b' }, pending.change)).toBe(false);
  expect(appliedProfileChange(saved, pending.change)).toBe(true);
  expect(profileChanges(saved, draft)).toEqual({ change: null, serviceIds: ['cut'] });
  expect(profileChanges({ ...saved, serviceIds: ['cut'] }, draft)).toEqual({
    change: null,
    serviceIds: null,
  });
});

it('can retry the first language edit after both the write and the roster check fail', async () => {
  const edits = toggleLanguageEdit(empty.languages, {}, 'uk');
  const saved = { ...empty, languages: ['uk', 'pl'] };
  const api = {
    setStaffLanguages: vi.fn().mockRejectedValue(new ApiError(503, 'Unavailable')),
    staff: vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce([saved]),
  };
  const retry = (languages: StaffList[number]['languages']) =>
    saveLanguages(api, 'org', 'loc', 'me', selectedLanguages(languages, edits));

  await expect(retry(empty.languages)).rejects.toThrow('Offline');
  expect(api.setStaffLanguages).toHaveBeenCalledTimes(1);
  await expect(retry(['pl'])).resolves.toBe(saved);
  expect(api.setStaffLanguages.mock.calls).toEqual([
    ['org', 'loc', 'me', ['uk']],
    ['org', 'loc', 'me', ['pl', 'uk']],
  ]);
});

it('resubmits a long legal name from an empty seller profile with renewed consent after a conflict', async () => {
  const draft: SellerProfile = {
    seller: {
      id: 'shop',
      organizationId: 'org',
      locationIds: [],
      name: 'Studio',
      status: 'draft',
      version: 1,
    },
    profile: null,
    agreementVersion: 'v1',
    countries: [],
    permittedCountries: ['PL'],
  };
  const legalName = 'Studio '.repeat(15) + 'Łódź';
  const values = {
    ...sellerFields(draft.profile),
    sellerType: 'salon',
    legalName,
    registrationNumber: '123',
    registrationCountry: 'PL',
    legalAddress: 'Polna 1',
    taxStatus: 'exempt',
    representative: 'Anna Nowak',
    contactEmail: 'anna@example.org',
    contactPhone: '+48500123456',
    returnCountry: 'PL',
    returnAddress: 'Polna 2',
  };
  const fresh = { ...draft, seller: { ...draft.seller, version: 2 }, agreementVersion: 'v2' };
  const conflict = new ApiError(409, 'Conflict');
  const api = {
    submitSellerProfile: vi.fn().mockRejectedValueOnce(conflict).mockResolvedValueOnce(fresh),
    sellerProfile: vi.fn().mockResolvedValue(fresh),
  };
  const submit = (data: SellerProfile) => {
    const body = sellerSubmission(data, values, true);
    if (!body) throw new Error('Expected a seller submission');
    return submitSellerProfile(api, 'org', 'shop', body);
  };

  await expect(submit(draft)).rejects.toBe(conflict);
  const current = await readSellerProfile(api, 'org', 'shop', new AbortController().signal);
  expect(sellerSubmission(current, values, false)).toBeNull();
  await expect(submit(current)).resolves.toBe(fresh);
  const expected = { ...values, legalName, vatId: null, acceptAgreement: true };
  expect(api.submitSellerProfile.mock.calls).toEqual([
    ['org', 'shop', { ...expected, version: 1, agreementVersion: 'v1' }],
    ['org', 'shop', { ...expected, version: 2, agreementVersion: 'v2' }],
  ]);
});
