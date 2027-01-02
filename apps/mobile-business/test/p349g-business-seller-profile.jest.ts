import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type SellerProfile } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { SellerProfileCard } from '../src/screens/SellerProfileCard';

// Keep the real buttons, fields and screen effects. Track only mounted native controls.
type Control = {
  children?: ReactNode;
  numberOfLines?: number;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean; busy?: boolean };
  value?: string | boolean;
  disabled?: boolean;
  onPress?: () => unknown;
  onChangeText?: (text: string) => void;
};
const mockControls = new Set<Control>();
jest.mock('react-native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  function Native(props: Control) {
    React.useLayoutEffect(() => {
      mockControls.add(props);
      return () => {
        mockControls.delete(props);
      };
    }, [props]);
    return React.Children.toArray(props.children).filter(React.isValidElement);
  }
  const group = ({ children }: Control) => children;
  return {
    View: Native,
    Modal: group,
    KeyboardAvoidingView: group,
    Text: Native,
    Pressable: Native,
    TextInput: Native,
    ActivityIndicator: () => null,
    StyleSheet: { create: (styles: object) => styles },
    Platform: { OS: 'android', select: () => ({}) },
    useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2 }),
  };
});
jest.mock('../src/FormScrollView', () => ({
  FocusedField: jest.requireActual<typeof import('react')>('react').createContext(null),
  FormScrollView: ({ children }: Control) => children,
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string) {
  const match = [...mockControls].find(
    (c) => (c.accessibilityLabel ?? c.accessibilityRole) === label,
  );
  if (!match) throw new Error('Missing control: ' + label);
  return match;
}
async function press(label: string) {
  const button = control(label);
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    await button.onPress!();
  });
}
function change(label: string, value: string) {
  act(() => control(label).onChangeText!(value));
}
function texts() {
  return [...mockControls].map((c) => [c.children].flat().join(''));
}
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
async function openSeller(first: SellerProfile = data) {
  const api = {
    sellers: jest.fn<BusinessApi['sellers']>().mockResolvedValue([first.seller]),
    sellerProfile: jest
      .fn<BusinessApi['sellerProfile']>()
      .mockResolvedValueOnce(first)
      .mockResolvedValue(data),
    submitSellerProfile: jest.fn<BusinessApi['submitSellerProfile']>().mockResolvedValue(data),
  };
  act(() =>
    root.render(
      h(SellerProfileCard, { api: api as unknown as BusinessApi, salon, t, subtitle: 'Shop' }),
    ),
  );
  await press(s.title);
  return api;
}

const draft: SellerProfile = {
  ...data,
  seller: { ...seller, status: 'draft' },
  profile: null,
  permittedCountries: [],
};

it('submits a linked empty draft using distinct accessible country selectors at 320px and 200% text', async () => {
  const api = await openSeller(draft);
  expect(texts()).toContain(fill(s.permits, { countries: s.none }));
  for (const field of ['registrationCountry', 'returnCountry'] as const) {
    const label = s.fields[field] + ' · ';
    const caption = [...mockControls].find((c) => c.children === s.fields[field]);
    expect(caption).toBeDefined();
    expect(caption?.numberOfLines).toBeUndefined();
    await press(label + s.choose);
    await press('Poland');
    expect(control(label + 'Poland').accessibilityRole).toBe('button');
  }
  await press(s.fields.sellerType + ' · ' + s.choose);
  await press(s.types.salon);
  for (const field of [
    'legalName',
    'registrationNumber',
    'legalAddress',
    'taxStatus',
    'representative',
    'contactEmail',
    'contactPhone',
    'returnAddress',
  ] as const) {
    expect(control(s.fields[field]).value).toBe('');
    change(s.fields[field], profile[field]);
  }
  await press('checkbox');
  await press(s.submitForReview);
  expect(api.submitSellerProfile).toHaveBeenCalledWith(
    'org',
    'shop',
    expect.objectContaining({
      sellerType: 'salon',
      registrationCountry: 'PL',
      returnCountry: 'PL',
      vatId: null,
      version: 4,
      acceptAgreement: true,
    }),
  );
  expect(texts()).toContain(s.saved);
});

it('distinguishes an omitted profile from an explicitly empty draft on retry', async () => {
  const incomplete = { ...draft };
  Reflect.deleteProperty(incomplete, 'profile');
  const api = await openSeller(incomplete);
  expect(texts()).toContain(t.error.generic);
  expect([...mockControls].some((c) => c.accessibilityLabel === s.submit)).toBe(false);
  api.sellerProfile.mockResolvedValueOnce(draft);
  await press(t.retry);
  expect(api.sellerProfile).toHaveBeenCalledTimes(2);
  expect(texts()).not.toContain(t.error.generic);
  expect(control(s.fields.contactPhone).value).toBe('');
  expect(control(s.submitForReview).disabled).toBeFalsy();
  expect(api.submitSellerProfile).not.toHaveBeenCalled();
});

it('requires a reload and fresh consent after a version conflict before resubmitting', async () => {
  const api = await openSeller();
  const fresh = {
    ...data,
    seller: { ...seller, version: 5 },
    agreementVersion: '3',
    profile: { ...profile, legalName: 'Updated studio' },
  };
  api.submitSellerProfile.mockRejectedValueOnce(new ApiError(409, 'conflict'));
  api.sellerProfile.mockResolvedValueOnce(fresh);
  api.submitSellerProfile.mockResolvedValueOnce({
    ...fresh,
    seller: { ...fresh.seller, version: 6 },
    profile: { ...fresh.profile, agreementVersion: '3' },
  });
  await press('checkbox');
  await press(s.submit);
  expect(texts()).toContain(s.reload);
  expect([...mockControls].some((c) => c.accessibilityLabel === s.submit)).toBe(false);
  await press(t.retry);
  expect(control(s.fields.legalName).value).toBe('Updated studio');
  expect(control('checkbox').accessibilityState?.checked).toBe(false);
  await press(s.submit);
  expect(api.submitSellerProfile).toHaveBeenCalledTimes(1);
  await press('checkbox');
  await press(s.submit);
  expect(api.submitSellerProfile).toHaveBeenNthCalledWith(
    2,
    'org',
    'shop',
    expect.objectContaining({
      version: 5,
      agreementVersion: '3',
      legalName: 'Updated studio',
      acceptAgreement: true,
    }),
  );
  expect(texts()).toContain(s.saved);
  expect(texts()).not.toContain(s.reload);
});

it('locks the form on a double tap and ignores a late save after reopening', async () => {
  const api = await openSeller();
  let resolve!: (value: SellerProfile) => void;
  api.submitSellerProfile.mockReturnValueOnce(
    new Promise<SellerProfile>((done) => {
      resolve = done;
    }),
  );
  await press('checkbox');
  const save = control(s.submit).onPress!;
  act(() => {
    void save();
    void save();
  });
  expect(api.submitSellerProfile).toHaveBeenCalledTimes(1);
  expect(control(s.submit).accessibilityState?.busy).toBe(true);
  expect(control(s.submit).disabled).toBe(true);
  expect(control('checkbox').disabled).toBe(true);
  await press(s.title);
  await press(s.title);
  change(s.fields.legalName, 'New edit');
  await act(async () => resolve({ ...data, profile: { ...profile, legalName: 'Old response' } }));
  expect(control(s.fields.legalName).value).toBe('New edit');
  expect(texts()).not.toContain(s.saved);
  expect(control(s.submitForReview).disabled).toBeFalsy();
  expect(api.submitSellerProfile).toHaveBeenCalledTimes(1);
});
