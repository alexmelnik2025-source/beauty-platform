import { expect, it, vi } from 'vitest';
import { ApiError, type SellerProfile, type SubmitSellerProfile } from '../src/api';
import { readSellerProfile, submitSellerProfile } from '../src/screens/sellerProfile';

const body: SubmitSellerProfile = {
  sellerType: 'salon',
  legalName: 'Studio',
  registrationNumber: '123',
  registrationCountry: 'PL',
  legalAddress: 'Polna 1',
  taxStatus: 'exempt',
  vatId: null,
  representative: 'Owner',
  contactEmail: 'owner@example.org',
  contactPhone: '+48123456789',
  returnCountry: 'PL',
  returnAddress: 'Polna 2',
  version: 4,
  agreementVersion: '2',
  acceptAgreement: true,
};
const fresh: SellerProfile = {
  seller: {
    id: 'shop',
    organizationId: 'org',
    name: 'Studio',
    locationIds: [],
    status: 'pending',
    version: 5,
  },
  agreementVersion: '2',
  countries: [],
  permittedCountries: [],
  profile: { ...body, acceptedAt: '2026-12-31T04:30:00Z', acceptedBy: 'owner' },
};

function saving() {
  let resolve!: (profile: SellerProfile) => void;
  let reject!: (error: Error) => void;
  const delayed = new Promise<SellerProfile>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  const api = {
    submitSellerProfile: vi.fn().mockReturnValueOnce(delayed).mockResolvedValue(fresh),
    sellerProfile: vi.fn().mockResolvedValue(fresh),
  };
  const write = submitSellerProfile(api, 'org', 'shop', body);
  return { api, write, resolve, reject, controller: new AbortController() };
}

it('blocks another PUT and reloads the profile after the original PUT settles', async () => {
  const { api, controller, resolve, write } = saving();
  const reopened = readSellerProfile(api, 'org', 'shop', controller.signal);
  const edits = { ...body, legalName: 'Changed' };
  await expect(submitSellerProfile(api, 'org', 'shop', edits)).rejects.toMatchObject({
    status: 409,
  });
  expect(api.submitSellerProfile).toHaveBeenCalledTimes(1);
  expect(api.submitSellerProfile).toHaveBeenCalledWith('org', 'shop', body);
  expect(api.sellerProfile).not.toHaveBeenCalled();
  const response = { ...fresh, permittedCountries: ['PL'] };
  resolve(response);
  expect(await write).toBe(response);
  expect(await reopened).toBe(fresh);
  expect(api.sellerProfile).toHaveBeenCalledWith('org', 'shop', controller.signal);
});

it.each([new ApiError(409, 'conflict'), new TypeError('offline')])(
  'preserves %s, reloads and permits retry',
  async (error) => {
    const { api, controller, write, reject } = saving();
    const reopened = readSellerProfile(api, 'org', 'shop', controller.signal);
    reject(error);
    await expect(write).rejects.toBe(error);
    expect(await reopened).toBe(fresh);
    await expect(submitSellerProfile(api, 'org', 'shop', { ...body, version: 5 })).resolves.toBe(
      fresh,
    );
  },
);

it('skips a closed form without cancelling the save or blocking other sellers', async () => {
  const { api, controller, resolve, write } = saving();
  const closed = readSellerProfile(api, 'org', 'shop', controller.signal);
  controller.abort();
  const { signal } = new AbortController();
  await readSellerProfile(api, 'other', 'shop', signal);
  await readSellerProfile(api, 'org', 'other', signal);
  resolve(fresh);
  await expect(closed).rejects.toThrow('Screen closed');
  expect(api.sellerProfile).toHaveBeenCalledTimes(2);
  expect(await write).toBe(fresh);
});
