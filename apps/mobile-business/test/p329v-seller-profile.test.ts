import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type SellerProfile } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { SellerProfileCard } from '../src/screens/SellerProfileCard';

type Control = {
  children?: ReactNode;
  accessibilityRole?: string;
  value?: string;
  onChangeText?: (text: string) => void;
  accessibilityLabel?: string;
  onPress?: () => unknown;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Pressable: control,
  View: control,
  Text: control,
}));
vi.mock('../src/formFields', () => ({ FormField: control, FieldGroup: control }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
const s = t.sellerProfile;
const salon = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Centre',
  city: 'Warsaw',
  role: 'owner',
  currency: 'PLN',
} as const;
const seller: SellerProfile['seller'] = {
  id: 'shop',
  organizationId: 'org',
  locationIds: ['loc'],
  name: 'Studio',
  version: 4,
  status: 'verified',
};
const profile: NonNullable<SellerProfile['profile']> = {
  sellerType: 'salon',
  legalName: 'Studio',
  registrationNumber: '123',
  registrationCountry: 'PL',
  legalAddress: 'Polna 1',
  taxStatus: 'exempt',
  vatId: null,
  representative: 'Test Owner',
  contactEmail: 'owner@example.org',
  contactPhone: '+48000000000',
  returnCountry: 'PL',
  returnAddress: 'Polna 2',
  agreementVersion: '1',
  acceptedAt: '2026-01-01T10:00:00Z',
  acceptedBy: 'owner',
};
const data: SellerProfile = {
  seller,
  profile,
  agreementVersion: '2',
  countries: [{ iso2: 'PL', name: 'Poland' }],
  permittedCountries: ['PL'],
};
function find(label: string) {
  return [...controls].find((c) => (c.accessibilityLabel ?? c.accessibilityRole) === label);
}
async function press(label: string) {
  const button = find(label);
  expect(button?.onPress, label).toBeDefined();
  await act(async () => {
    await button!.onPress!();
  });
}
async function open(first: SellerProfile, shops = [seller]) {
  const api = {
    sellers: vi.fn().mockResolvedValue(shops),
    sellerProfile: vi.fn().mockResolvedValueOnce(first).mockResolvedValue(data),
    submitSellerProfile: vi.fn().mockResolvedValue(data),
    createSeller: vi.fn().mockResolvedValue(seller),
  };
  act(() =>
    root.render(
      createElement(SellerProfileCard, {
        api: api as unknown as BusinessApi,
        salon,
        t,
        subtitle: 'Shop',
      }),
    ),
  );
  await press(s.title);
  return api;
}

const moved = {
  ...data,
  seller: { ...seller, locationIds: ['another-location'] },
  profile: { ...profile, contactEmail: 'elsewhere@example.org' },
};

it('hides a seller moved to another location after listing and allows a fresh read', async () => {
  const api = await open(moved);
  expect(find(s.fields.contactEmail)).toBeUndefined();
  expect(find(s.submit)).toBeUndefined();
  await press(t.retry);
  expect(api.sellerProfile).toHaveBeenCalledTimes(2);
  expect(find(s.fields.contactEmail)?.value).toBe(profile.contactEmail);
});

it('does not replace edits with a save response from another location', async () => {
  const api = await open(data);
  api.submitSellerProfile.mockResolvedValueOnce(moved);
  act(() => find(s.fields.contactEmail)!.onChangeText!('edit@example.org'));
  await press('checkbox');
  await press(s.submit);
  expect(find(s.fields.contactEmail)?.value).toBe('edit@example.org');
  expect([...controls].some((c) => c.children === t.error.generic)).toBe(true);
});

it('still lets an owner choose an unlinked seller', async () => {
  const unlinked = { ...seller, locationIds: [] };
  const api = await open({ ...data, seller: unlinked }, [unlinked]);
  expect(api.sellerProfile).not.toHaveBeenCalled();
  await press(seller.name);
  expect(find(s.fields.contactEmail)?.value).toBe(profile.contactEmail);
});

it('shows a validation failure for a path outside the form without exposing server text', async () => {
  const api = await open(data);
  api.submitSellerProfile.mockRejectedValueOnce(
    new ApiError(400, 'invalid', 'VALIDATION_ERROR', [
      { path: 'version', message: 'private detail' },
    ]),
  );
  await press('checkbox');
  await press(s.submit);
  const messages = [...controls].map((c) => c.children);
  expect(messages).toContain(t.error.generic);
  expect(messages).not.toContain('private detail');
  await press(s.submit);
  expect([...controls].some((c) => c.children === s.saved)).toBe(true);
});

async function doublePress(label: string) {
  const tap = find(label)!.onPress!;
  await act(async () => {
    await Promise.all([tap(), tap()]);
  });
}

it('creates only once on a double tap and retries a failed save without losing consent', async () => {
  const api = await open(data, []);
  await doublePress(fill(s.create, { name: salon.locationName }));
  expect(api.createSeller).toHaveBeenCalledTimes(1);
  api.submitSellerProfile.mockRejectedValueOnce(new TypeError('Network request failed'));
  await press('checkbox');
  await doublePress(s.submit);
  expect(api.submitSellerProfile).toHaveBeenCalledTimes(1);
  expect([...controls].some((c) => c.children === t.error.network)).toBe(true);
  await press(s.submit);
  expect(api.submitSellerProfile).toHaveBeenCalledTimes(2);
  expect([...controls].some((c) => c.children === s.saved)).toBe(true);
});
