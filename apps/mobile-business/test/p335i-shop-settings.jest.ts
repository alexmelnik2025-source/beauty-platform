import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import type { BusinessApi, Location, Product, SellerProfile } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ProductVisibility } from '../src/screens/ProductVisibility';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { SellerProfileCard } from '../src/screens/SellerProfileCard';
import { ShopPolicyRows } from '../src/screens/ShopPolicyRows';
import { shopPolicyWords } from '../src/screens/shopPolicyWords';

// Keep the real buttons, fields and screen effects. Track only mounted native controls.
type Control = {
  children?: ReactNode;
  numberOfLines?: number;
  style?: { flex?: number; flexBasis?: string };
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean };
  value?: string | boolean;
  disabled?: boolean;
  onPress?: () => unknown;
  onChangeText?: (text: string) => void;
  onValueChange?: (value: boolean) => void;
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
    Switch: Native,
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
async function openSeller(first: unknown = data) {
  const api = {
    sellers: jest.fn<BusinessApi['sellers']>().mockResolvedValue([seller]),
    sellerProfile: jest
      .fn<BusinessApi['sellerProfile']>()
      .mockResolvedValueOnce(first as SellerProfile)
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

it.each([
  null,
  { ...data, seller: { ...seller, version: 0 } },
  { ...data, profile: { ...profile, legalName: '  ' } },
])('retries an unusable seller profile (%#)', async (first) => {
  await openSeller(first);
  expect([...mockControls].some((c) => c.accessibilityLabel === s.submit)).toBe(false);
  await press(t.retry);
  expect(control(s.fields.legalName).value).toBe(profile.legalName);
});

it('keeps edits and consent on a blank required field in the save response', async () => {
  const api = await openSeller();
  change(s.fields.legalName, 'New name');
  await press('checkbox');
  api.submitSellerProfile.mockResolvedValueOnce({
    ...data,
    profile: { ...profile, contactPhone: ' ' },
  });
  const save = control(s.submitForReview).onPress!;
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(api.submitSellerProfile).toHaveBeenCalledTimes(1);
  expect(texts()).not.toContain(s.saved);
  expect(control(s.fields.legalName).value).toBe('New name');
  expect(control('checkbox').accessibilityState?.checked).toBe(true);
  await press(s.submitForReview);
  expect(texts()).toContain(s.saved);
});

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

it('ignores a late profile after closing and reopening the card', async () => {
  const late = pending<SellerProfile>();
  await openSeller(late.promise);
  await press(s.title);
  await press(s.title);
  await act(async () => late.resolve({ ...data, profile: { ...profile, legalName: 'Old' } }));
  expect(control(s.fields.legalName).value).toBe(profile.legalName);
});

const words = simpleShopWords.en;
const product = {
  id: 'p',
  name: 'Clay',
  inSalonShop: true,
  inMarketplace: true,
  catalogProductId: 'card',
} as Product;
const hidden = { ...product, inSalonShop: false, inMarketplace: false };
function visibility(first: unknown) {
  const updateProduct = jest
    .fn<BusinessApi['updateProduct']>()
    .mockResolvedValueOnce(first as Product)
    .mockResolvedValue(hidden);
  const onReload = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
  act(() =>
    root.render(
      h(ProductVisibility, {
        api: { updateProduct } as unknown as BusinessApi,
        salon,
        t,
        locale: 'en',
        product,
        more: false,
        catalogReady: true,
        children: null,
        onReload,
      }),
    ),
  );
  return { updateProduct, onReload };
}
async function toggle(label: string, value: boolean) {
  const tap = control(label).onValueChange!;
  await act(async () => {
    tap(value);
    tap(value);
  });
}
it.each([
  null,
  {},
  { id: 'p', inSalonShop: false },
  { ...hidden, id: 'other' },
  { ...hidden, inMarketplace: true },
])('requires confirmation of both listings before reporting success (%#)', async (first) => {
  const { updateProduct, onReload } = visibility(first);
  await toggle(words.salon, false);
  expect(updateProduct).toHaveBeenCalledTimes(1);
  expect(texts()).not.toContain(t.salon.saved);
  expect(control(words.salon).value).toBe(true);
  expect(control(words.market).value).toBe(true);
  await toggle(words.salon, false);
  expect(updateProduct).toHaveBeenCalledTimes(2);
  expect(onReload).toHaveBeenCalledTimes(1);
  expect(texts()).toContain(t.salon.saved);
});
it('allows a new visibility request after a network failure', async () => {
  const { updateProduct, onReload } = visibility(
    Promise.reject(new TypeError('Network request failed')),
  );
  await toggle(words.salon, false);
  expect(texts()).toContain(t.error.network);
  expect(control(words.salon).disabled).toBe(false);
  await toggle(words.salon, false);
  expect(updateProduct).toHaveBeenCalledTimes(2);
  expect(onReload).toHaveBeenCalledTimes(1);
});

it('does not refresh after leaving during a visibility change', async () => {
  const late = pending<Product>();
  const { onReload } = visibility(late.promise);
  await toggle(words.salon, false);
  act(() => root.render(null));
  await act(async () => late.resolve(hidden));
  expect(onReload).not.toHaveBeenCalled();
});

const w = shopPolicyWords.en;
function policy(first: unknown) {
  const updateLocation = jest
    .fn<BusinessApi['updateLocation']>()
    .mockResolvedValueOnce(first as Location)
    .mockResolvedValue({ version: 9, shopPaused: true } as Location);
  const onSaved = jest.fn();
  const onRefresh = jest.fn();
  act(() =>
    root.render(
      h(ShopPolicyRows, {
        api: { updateLocation } as unknown as BusinessApi,
        salon,
        locale: 'en',
        t,
        location: { id: 'loc', version: 7, shopPaused: false } as Location,
        canEdit: true,
        onSaved,
        onRefresh,
      }),
    ),
  );
  return { updateLocation, onSaved, onRefresh };
}
it.each([null, {}, { version: 8, shopPaused: false }])(
  'refreshes an unconfirmed pause and allows retry (%#)',
  async (first) => {
    const { updateLocation, onSaved, onRefresh } = policy(first);
    await toggle(w.pause, true);
    expect(updateLocation).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(control(w.pause).value).toBe(false);
    await toggle(w.pause, true);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ shopPaused: true }));
  },
);
it('keeps a zero threshold editable when the reply disables warnings', async () => {
  const { onSaved, onRefresh } = policy({ version: 8, shopLowStockAt: null });
  await press([w.warn, w.low, w.off].join(', '));
  const label = w.low + ' (' + w.unit + ')';
  change(label, '0');
  await press(w.done);
  expect(onSaved).not.toHaveBeenCalled();
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(control(label).value).toBe('0');
});
it('keeps the selected period open if the server returns another period', async () => {
  const { onSaved, onRefresh } = policy({ version: 8, shopReservationDays: 14 });
  await press([w.hold, w.missed, '14 days'].join(', '));
  await press('radio');
  await press(w.done);
  expect(onSaved).not.toHaveBeenCalled();
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(control('radio').accessibilityState?.checked).toBe(true);
});

it('ignores a late policy response after leaving', async () => {
  const late = pending<Location>();
  const { onSaved, onRefresh } = policy(late.promise);
  await toggle(w.pause, true);
  act(() => root.render(null));
  await act(async () => late.resolve({ version: 8 } as Location));
  expect(onSaved).not.toHaveBeenCalled();
  expect(onRefresh).not.toHaveBeenCalled();
});
it('keeps full accessible labels and wrapping space at 320px with 200% text', async () => {
  await openSeller();
  expect(control(s.title).accessibilityRole).toBe('button');
  expect(control(s.fields.contactPhone).value).toBe(profile.contactPhone);
  visibility(hidden);
  expect(control(words.market).value).toBe(true);
  for (const label of [words.salon, words.market]) {
    const text = [...mockControls].find((c) => c.children === label);
    expect(text?.style?.flex).toBe(1);
    expect(text?.numberOfLines).toBeUndefined();
  }
  policy(null);
  expect(control([w.warn, w.low, w.off].join(', ')).accessibilityRole).toBe('button');
  expect([...mockControls].filter((c) => c.style?.flexBasis === '100%')).toHaveLength(3);
});
