import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, isValidElement, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type Location, type SellerProfile } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { OfflineError } from '../src/network';
import { locationCache } from '../src/salonReadCache';
import { ShippingSettingsCard } from '../src/screens/ShippingSettingsCard';
import { simpleShopWords } from '../src/screens/simpleShopWords';
import { SellerProfileCard } from '../src/screens/SellerProfileCard';
import { ShopPolicyRows } from '../src/screens/ShopPolicyRows';
import { shopPolicyWords } from '../src/screens/shopPolicyWords';

// Keep the real buttons, fields and screen effects. Track only mounted native controls.
type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean };
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  nativeID?: string;
  value?: string | boolean;
  disabled?: boolean;
  onPress?: () => void;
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
    View: group,
    Modal: group,
    KeyboardAvoidingView: group,
    Text: Native,
    Pressable: Native,
    Switch: Native,
    TextInput: Native,
    ActivityIndicator: () => null,
    StyleSheet: { create: (styles: object) => styles },
    Platform: { OS: 'android', select: () => ({}) },
    useWindowDimensions: () => ({ fontScale: 1 }),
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
function expectFieldError(label: string, message: string) {
  const field = control(label);
  expect(field['aria-invalid']).toBe(true);
  expect(field['aria-describedby']).toBeTruthy();
  const error = [...mockControls].find((c) => c.nativeID === field['aria-describedby']);
  expect(error?.children).toContain(message);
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
async function openSeller(result: SellerProfile = data, empty = false) {
  const api = {
    sellers: jest.fn<BusinessApi['sellers']>().mockResolvedValue(empty ? [] : [result.seller]),
    createSeller: jest.fn<BusinessApi['createSeller']>().mockResolvedValue(result.seller),
    sellerProfile: jest.fn<BusinessApi['sellerProfile']>().mockResolvedValue(result),
    submitSellerProfile: jest.fn<BusinessApi['submitSellerProfile']>(),
  };
  act(() =>
    root.render(
      h(SellerProfileCard, { api: api as unknown as BusinessApi, salon, t, subtitle: 'Shop' }),
    ),
  );
  expect(api.sellers).not.toHaveBeenCalled();
  await press(s.title);
  return api;
}

it('announces the courier on the native shipping disclosure and the payment terms inside', async () => {
  act(() =>
    root.render(
      h(ShippingSettingsCard, {
        api: {} as BusinessApi,
        salon,
        t,
        locale: 'en',
        canEdit: true,
        location: { shopFulfillment: ['shipping'] } as Location,
        onSaved: jest.fn(),
        onRefresh: jest.fn(),
      }),
    ),
  );
  const heading = [...mockControls].find(
    (c) => c.accessibilityRole === 'button' && c.accessibilityLabel !== t.shipping.save,
  );
  expect(heading?.accessibilityLabel).toContain(simpleShopWords.en.courier);
  expect(heading?.accessibilityHint).toBe(simpleShopWords.en.courierHint);
  const terms = () => [...mockControls].some((c) => c.accessibilityLabel === t.shipping.enable);
  expect(terms()).toBe(false);
  await press(heading!.accessibilityLabel!);
  expect(t.shipping.enable).toContain('on delivery');
  expect(terms()).toBe(true);
});

it('exposes missing consent on the focused checkbox until it is checked', async () => {
  await openSeller();
  await press(s.submit);
  expect(control('checkbox')['aria-invalid']).toBe(true);
  expect(control('checkbox').accessibilityHint).toBe(s.consent);
  await press('checkbox');
  expect(control('checkbox')['aria-invalid']).toBe(false);
  expect(control('checkbox').accessibilityHint).toBeUndefined();
});

it('creates a draft for an empty salon and flags only required fields and consent', async () => {
  const api = await openSeller(
    { ...data, seller: { ...data.seller, status: 'draft' }, profile: null, permittedCountries: [] },
    true,
  );
  expect(api.sellerProfile).not.toHaveBeenCalled();
  await press(fill(s.create, { name: salon.locationName }));
  expect(api.createSeller).toHaveBeenCalledWith('org', 'loc', 'Centre');
  expect(control(s.fields.legalName).value).toBe('');
  await press(s.submitForReview);
  expect(api.submitSellerProfile).not.toHaveBeenCalled();
  expectFieldError(s.fields.legalName, s.invalid);
  expect(control(s.fields.vatId)['aria-invalid']).toBe(false);
  expect(texts()).toContain('! ' + s.consent);
  change(s.fields.legalName, 'Studio');
  await press('checkbox');
  expect(control(s.fields.legalName)['aria-invalid']).toBe(false);
  expectFieldError(s.fields.contactPhone, s.invalid);
  expect(texts()).not.toContain('! ' + s.consent);
});

it('warns only while the registered business differs and saves contacts without review', async () => {
  const api = await openSeller({
    ...data,
    countries: [...data.countries, { iso2: 'DE', name: 'Germany' }],
  });
  change(s.fields.registrationNumber, '98765');
  expect(texts()).toContain(s.warning);
  change(s.fields.registrationNumber, ' 123 ');
  expect(texts()).not.toContain(s.warning);
  change(s.fields.vatId, 'PL1234567890');
  expect(texts()).toContain(s.warning);
  change(s.fields.vatId, ' ');
  expect(texts()).not.toContain(s.warning);
  await press(s.fields.registrationCountry + ' · Poland');
  await press('Germany');
  expect(texts()).toContain(s.warning);
  await press(s.fields.registrationCountry + ' · Germany');
  await press('Poland');
  change(s.fields.contactPhone, '+48555123456');
  expect(texts()).not.toContain(s.warning);
  await press('checkbox');
  api.submitSellerProfile.mockResolvedValue({
    ...data,
    seller: { ...seller, version: 5 },
    profile: { ...profile, contactPhone: '+48555123456' },
  });
  await press(s.submit);
  expect(texts()).toContain(s.saved);
  expect(texts()).not.toContain(s.sentForReview);
  expect(texts()).not.toContain(s.warning);
  expect(control(s.fields.contactPhone).value).toBe('+48555123456');
});

it('requires fresh consent, submits edits and displays the profile returned by the server', async () => {
  const api = await openSeller();
  expect(api.sellerProfile).toHaveBeenCalledWith('org', 'shop', expect.any(AbortSignal));
  expect(control(s.fields.contactEmail).value).toBe(profile.contactEmail);
  expect(texts()).not.toContain(s.warning);
  change(s.fields.contactPhone, '+48555123456');
  change(s.fields.contactEmail, 'contact@example.org');
  expect(texts()).not.toContain(s.warning);
  change(s.fields.legalName, 'new studio');
  expect(texts()).toContain(s.warning);
  await press(s.submitForReview);
  expect(api.submitSellerProfile).not.toHaveBeenCalled();
  await press('checkbox');
  api.submitSellerProfile.mockResolvedValue({
    ...data,
    profile: { ...profile, legalName: 'New Studio' },
    seller: { ...data.seller, status: 'pending', version: 5 },
  });
  await press(s.submitForReview);
  expect(api.submitSellerProfile).toHaveBeenCalledWith(
    'org',
    'shop',
    expect.objectContaining({
      legalName: 'new studio',
      vatId: null,
      version: 4,
      agreementVersion: '2',
      acceptAgreement: true,
    }),
  );
  expect(control(s.fields.legalName).value).toBe('New Studio');
  expect(texts()).toContain(s.sentForReview);
  expect(texts()).not.toContain(s.warning);
  expect(control('checkbox').accessibilityState?.checked).toBe(false);
  expect(control(s.submitForReview).disabled).toBe(true);
});

it('links server errors to individual inputs and clears only the edited one', async () => {
  const api = await openSeller();
  api.submitSellerProfile.mockRejectedValue(
    new ApiError(400, 'invalid', 'VALIDATION_ERROR', [
      { path: 'contactPhone', message: 'phone' },
      { path: 'contactEmail', message: 'email' },
    ]),
  );
  await press('checkbox');
  await press(s.submit);
  expectFieldError(s.fields.contactEmail, s.invalid);
  expectFieldError(s.fields.contactPhone, s.invalid);
  change(s.fields.contactEmail, 'new@example.org');
  expect(control(s.fields.contactEmail)['aria-invalid']).toBe(false);
  expectFieldError(s.fields.contactPhone, s.invalid);
  expect(texts()).not.toContain(s.saved);
});

it.each([new OfflineError(), new TypeError('Network request failed')])(
  'retains the seller draft and consent until manual retry after %p',
  async (failure) => {
    const api = await openSeller();
    api.submitSellerProfile.mockRejectedValueOnce(failure).mockResolvedValue(data);
    change(s.fields.returnAddress, 'Polna 3');
    await press('checkbox');
    await press(s.submit);
    if (failure instanceof TypeError) expect(texts()).toContain(t.error.network);
    expect(control('checkbox').accessibilityState?.checked).toBe(true);
    expect(texts()).not.toContain(s.saved);
    expect(control(s.fields.returnAddress).value).toBe('Polna 3');
    expect(api.submitSellerProfile).toHaveBeenCalledTimes(1);
    await press(s.submit);
    expect(api.submitSellerProfile).toHaveBeenNthCalledWith(
      2,
      'org',
      'shop',
      expect.objectContaining({ returnAddress: 'Polna 3' }),
    );
    expect(texts()).toContain(s.saved);
    expect(texts()).not.toContain(t.error.network);
  },
);

const w = shopPolicyWords.en;
const stockLabel = w.low + ' (' + w.unit + ')';
function showPolicy(settings: Partial<Location> = {}) {
  const location = { id: 'loc', name: 'Centre', version: 7, ...settings } as Location;
  const updateLocation = jest
    .fn<BusinessApi['updateLocation']>()
    .mockResolvedValue({ version: 8 } as Location);
  const onSaved = jest.fn();
  const onRefresh = jest.fn();
  act(() =>
    root.render(
      h(ShopPolicyRows, {
        api: { updateLocation } as unknown as BusinessApi,
        salon,
        t,
        locale: 'en',
        location,
        canEdit: true,
        onSaved,
        onRefresh,
      }),
    ),
  );
  return { updateLocation, onSaved, onRefresh };
}

it('shows default rules, associates invalid stock with the input and accepts zero', async () => {
  const { updateLocation, onSaved } = showPolicy();
  expect(control([w.hold, w.missed, '14 days'].join(', ')).disabled).toBe(false);
  expect(control(w.pause).value).toBe(false);
  await press([w.warn, w.low, 'Off'].join(', '));
  expect(control(stockLabel).value).toBe('');
  change(stockLabel, '-1');
  expectFieldError(stockLabel, t.products.stockInvalid);
  expect(control(w.done).disabled).toBe(true);
  expect(updateLocation).not.toHaveBeenCalled();
  change(stockLabel, '0');
  expect(control(stockLabel)['aria-invalid']).toBe(false);
  await press(w.done);
  expect(updateLocation).toHaveBeenCalledWith('org', 'loc', 7, { shopLowStockAt: 0 });
  expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ version: 8, shopLowStockAt: 0 }));
  expect(texts()).not.toContain(w.hint);
});

it('keeps the cleared threshold after losing connection and retries with null', async () => {
  const { updateLocation, onSaved } = showPolicy({ shopLowStockAt: 5, shopPaused: true });
  updateLocation
    .mockRejectedValueOnce(new OfflineError())
    .mockResolvedValueOnce({ version: 8, shopLowStockAt: null } as Location);
  expect(control(w.pause).value).toBe(true);
  await press([w.warn, w.low, '5 pcs'].join(', '));
  expect(control(stockLabel).value).toBe('5');
  change(stockLabel, '');
  await press(w.done);
  expect(texts()).toContain('! ' + t.offline.title);
  expect(control(stockLabel).value).toBe('');
  expect(onSaved).not.toHaveBeenCalled();
  expect(updateLocation).toHaveBeenCalledTimes(1);
  await press(w.done);
  expect(updateLocation).toHaveBeenNthCalledWith(2, 'org', 'loc', 7, { shopLowStockAt: null });
  expect(onSaved).toHaveBeenCalledWith(
    expect.objectContaining({ shopLowStockAt: null, shopPaused: true, version: 8 }),
  );
  expect(texts()).not.toContain('! ' + t.offline.title);
});

it('preserves a custom reservation period in the choices and saves the selected preset', async () => {
  const { updateLocation, onSaved } = showPolicy({ shopReservationDays: 10 });
  await press([w.hold, w.missed, '10 days'].join(', '));
  const radio = (label: string) =>
    [...mockControls].find(
      (c) =>
        c.accessibilityRole === 'radio' &&
        [c.children]
          .flat()
          .some((child) => isValidElement<Control>(child) && child.props.children === label),
    )!;
  expect(radio('10 days').accessibilityState?.checked).toBe(true);
  act(() => radio('7 days').onPress!());
  expect(radio('7 days').accessibilityState?.checked).toBe(true);
  await press(w.done);
  expect(updateLocation).toHaveBeenCalledWith('org', 'loc', 7, { shopReservationDays: 7 });
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(texts()).not.toContain(w.release);
});

it('keeps the confirmed pause switch and refreshes on a version conflict', async () => {
  const { updateLocation, onRefresh, onSaved } = showPolicy({ shopPaused: false });
  updateLocation.mockRejectedValueOnce(new ApiError(409, 'conflict'));
  await act(async () => {
    control(w.pause).onValueChange!(true);
  });
  expect(updateLocation).toHaveBeenCalledWith('org', 'loc', 7, { shopPaused: true });
  expect(control(w.pause).value).toBe(false);
  expect(texts()).toContain('! ' + t.salon.changedMeanwhile);
  expect(onSaved).not.toHaveBeenCalled();
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

it('links a rejected threshold to its field and clears it on edit', async () => {
  const { updateLocation } = showPolicy({ shopLowStockAt: 5 });
  updateLocation.mockRejectedValueOnce(
    new ApiError(400, 'invalid', 'VALIDATION_ERROR', [
      { path: 'shopLowStockAt', message: 'invalid' },
    ]),
  );
  await press([w.warn, w.low, '5 pcs'].join(', '));
  change(stockLabel, '10');
  const save = control(w.done).onPress!;
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(updateLocation).toHaveBeenCalledTimes(1);
  expectFieldError(stockLabel, t.products.stockInvalid);
  expect(control(stockLabel).value).toBe('10');
  change(stockLabel, '8');
  expect(control(stockLabel)['aria-invalid']).toBe(false);
  await press(w.done);
  expect(updateLocation).toHaveBeenLastCalledWith('org', 'loc', 7, { shopLowStockAt: 8 });
});

it('keeps the selected custom period visible after a conflict refresh', async () => {
  const { updateLocation, onRefresh } = showPolicy({ shopReservationDays: 10 });
  updateLocation.mockRejectedValueOnce(new ApiError(409, 'conflict'));
  await press([w.hold, w.missed, '10 days'].join(', '));
  await press(w.done);
  expect(onRefresh).toHaveBeenCalledTimes(1);
  const retry = showPolicy({ shopReservationDays: 12, version: 8 });
  const checked = [...mockControls].filter(
    (c) => c.accessibilityRole === 'radio' && c.accessibilityState?.checked,
  );
  expect(checked).toHaveLength(1);
  expect(texts()).toContain('10 days');
  await press(w.done);
  expect(retry.updateLocation).toHaveBeenCalledWith('org', 'loc', 8, { shopReservationDays: 10 });
});

it('makes the other settings screens read the salon again after a change here', async () => {
  // Opened a moment ago in "Messages": that version is old once the shop rules are saved.
  locationCache.set(salon, { id: 'loc', version: 7 } as Location);
  const { updateLocation } = showPolicy({ shopPaused: false });
  await act(async () => {
    control(w.pause).onValueChange!(true);
  });
  expect(updateLocation).toHaveBeenCalledTimes(1);
  expect(locationCache.peek(salon)).toBeUndefined();

  // A lost answer may have been saved too.
  locationCache.set(salon, { id: 'loc', version: 7 } as Location);
  updateLocation.mockRejectedValueOnce(new OfflineError());
  await act(async () => {
    control(w.pause).onValueChange!(true);
  });
  expect(locationCache.peek(salon)).toBeUndefined();
});

it('makes the other settings screens read the salon again after a delivery change', async () => {
  locationCache.set(salon, { id: 'loc', version: 7 } as Location);
  const updateLocation = jest
    .fn<BusinessApi['updateLocation']>()
    .mockResolvedValue({ version: 8 } as Location);
  act(() =>
    root.render(
      h(ShippingSettingsCard, {
        api: { updateLocation } as unknown as BusinessApi,
        salon,
        t,
        locale: 'en',
        canEdit: true,
        initiallyOpen: true,
        location: {
          version: 7,
          shopFulfillment: ['shipping'],
          shippingPriceGrosze: 1500,
        } as Location,
        onSaved: jest.fn(),
        onRefresh: jest.fn(),
      }),
    ),
  );
  await press(t.shipping.save);
  expect(updateLocation).toHaveBeenCalledTimes(1);
  expect(locationCache.peek(salon)).toBeUndefined();
});
