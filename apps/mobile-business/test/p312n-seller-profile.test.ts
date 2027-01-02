import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, SellerProfile } from '../src/api';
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
  representative: 'Anna Nowak',
  contactEmail: 'anna@example.org',
  contactPhone: '+48500123456',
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
async function open(first: unknown, shops: unknown = [seller]) {
  const api = {
    sellers: vi.fn().mockResolvedValueOnce(shops).mockResolvedValue([seller]),
    sellerProfile: vi.fn().mockResolvedValueOnce(first).mockResolvedValue(data),
    createSeller: vi.fn().mockResolvedValue({ ...seller, id: '' }),
    submitSellerProfile: vi
      .fn()
      .mockResolvedValueOnce({ ...data, profile: null })
      .mockResolvedValue(data),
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

it.each([
  null,
  { ...data, seller: { ...seller, id: 'other' } },
  { ...data, seller: { ...seller, organizationId: 'other' } },
  { ...data, countries: [null] },
  { ...data, permittedCountries: undefined },
  { ...data, profile: { ...profile, acceptedAt: null } },
  { ...data, agreementVersion: undefined },
])('allows retry for an invalid profile response (%#)', async (first) => {
  await open(first);
  expect(find(s.submit)).toBeUndefined();
  await press(t.retry);
  expect(find(s.fields.legalName)?.value).toBe(profile.legalName);
});

it('reloads a list with a missing seller ID', async () => {
  await open(data, [{ ...seller, id: '' }]);
  await press(t.retry);
  expect(find(s.submit)).toBeDefined();
});

it('rechecks the list after an incomplete create response without repeating the write', async () => {
  const api = await open(data, []);
  await press(fill(s.create, { name: salon.locationName }));
  await press(t.retry);
  expect(api.createSeller).toHaveBeenCalledTimes(1);
  expect(find(s.submit)).toBeDefined();
});

it('keeps edits and consent when the submit response lacks a saved profile', async () => {
  const api = await open(data);
  act(() => find(s.fields.legalName)!.onChangeText!('New name'));
  await press('checkbox');
  await press(s.submitForReview);
  expect(find(s.fields.legalName)?.value).toBe('New name');
  expect([...controls].some((c) => c.children === t.error.generic)).toBe(true);
  await press(s.submitForReview);
  expect(api.submitSellerProfile).toHaveBeenCalledTimes(2);
  expect([...controls].some((c) => c.children === s.saved)).toBe(true);
});

it('shows draft fields and requires a reload before writing without a version', async () => {
  const draft = { id: 'shop', name: 'Studio', locationIds: ['loc'], status: 'draft' };
  const api = await open({ ...data, seller: draft, profile: null }, [draft]);
  await press('checkbox');
  expect(find(s.submit)).toBeUndefined();
  await press(t.retry);
  expect(find(s.submit)).toBeDefined();
  expect(api.submitSellerProfile).not.toHaveBeenCalled();
});
