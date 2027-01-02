import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { type BusinessApi, type SellerProfile } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SellerProfileCard } from '../src/screens/SellerProfileCard';
import { ProfileScreen } from '../src/screens/ProfileScreen';
import { StaffProfileSection } from '../src/screens/StaffProfileSection';
import { launchImageLibraryAsync } from 'expo-image-picker';

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('../src/screens/RateSteps', () => ({ RateProgress: () => null }));

// Keep the real buttons, fields and screen effects. Track only mounted native controls.
type Control = {
  source?: { uri: string };
  'aria-invalid'?: boolean;
  style?: { width?: number; flex?: number };
  onRequestClose?: () => void;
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
    Modal: Native,
    Image: Native,
    Switch: Native,
    ScrollView: Native,
    BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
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
  jest.restoreAllMocks();
  jest.mocked(launchImageLibraryAsync).mockReset();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string, pressable = false) {
  const match = [...mockControls].find(
    (c) => (c.accessibilityLabel ?? c.accessibilityRole) === label && (!pressable || c.onPress),
  );
  if (!match) throw new Error('Missing control: ' + label);
  return match;
}
async function press(label: string) {
  const button = control(label, true);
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
const person = {
  id: 'me',
  displayName: 'Anna Nowak',
  languages: ['en'],
  active: true,
  version: 2,
  specialties: [],
  serviceIds: ['cut'],
  photoUrl: null,
};
const service = { id: 'cut', name: 'Cut', active: true, staffIds: ['me'] };

function selectPhoto() {
  jest.mocked(launchImageLibraryAsync).mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cut.jpg', width: 600, height: 600, mimeType: 'image/jpeg' }],
  });
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(new Blob(['cut'], { type: 'image/jpeg' })));
}
const images = () => [...mockControls].filter((c) => c.source);

it('keeps the language draft through a failed first portfolio upload and a cancelled exit at 320px', async () => {
  selectPhoto();
  const onBack = jest.fn();
  const caption = 'Layered haircut '.repeat(10).trim();
  const work = { id: 'w', url: '/cut.jpg', caption, serviceName: service.name };
  const api = {
    staff: async () => [person],
    services: async () => [service],
    portfolio: jest
      .fn<() => Promise<unknown[]>>()
      .mockResolvedValueOnce([])
      .mockResolvedValue([work]),
    addWork: jest.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('offline')),
    absoluteUrl: (path: string) => path,
    setStaffLanguages: jest.fn(),
  };
  await act(async () =>
    root.render(
      h(ProfileScreen, {
        salon: { ...salon, role: 'staff' },
        staffId: person.id,
        api: api as unknown as BusinessApi,
        t,
        locale: 'en',
        onBack,
      }),
    ),
  );
  await press(t.newVisit.change);
  await press('Polski');
  const gallery = t.salonProfile;
  await press(gallery.portfolio);
  expect(images()).toHaveLength(0);
  change(gallery.caption, caption);
  await press(gallery.addWork);
  expect(api.addWork).not.toHaveBeenCalled();
  await press(gallery.addWork);
  expect(api.addWork).toHaveBeenCalledTimes(1);
  expect(texts()).not.toContain(t.salon.photoAdded);
  await press(t.profile.back);
  expect(onBack).not.toHaveBeenCalled();
  act(() => control(t.settings.saveAsk).onRequestClose!());
  expect(control('Polski').accessibilityState?.checked).toBe(true);
  expect(control(gallery.caption).value).toBe(caption);
  expect(images()[0]?.source?.uri).toBe('file:///cut.jpg');
  await press(t.retry);
  expect(api.addWork).toHaveBeenCalledTimes(1);
  expect(texts()).toContain(t.salon.photoAdded);
  expect(control(gallery.caption).value).toBe('');
  await press(caption + ' · ' + service.name);
  const full = images().find((c) => c.style?.flex === 1);
  expect(full?.source?.uri).toBe(work.url);
  expect(full?.style?.width).toBeUndefined();
  const captions = [...mockControls].filter(
    (c) => Array.isArray(c.children) && c.children.includes(caption),
  );
  expect(captions).toHaveLength(2);
  for (const label of captions) expect(label.numberOfLines).toBeUndefined();
  await press(t.visit.close);
  await press(t.profile.back);
  await press(t.settings.dontSave);
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(api.setStaffLanguages).not.toHaveBeenCalled();
  expect(control('Polski').accessibilityState?.checked).toBe(false);
});

it('keeps initials after a failed portrait upload and restores the original name after cancelling a blank edit', async () => {
  selectPhoto();
  const p = t.staffProfile;
  const onSaved = jest.fn(),
    onRenamed = jest.fn();
  const api = {
    staff: async () => [person],
    services: async () => [service],
    setStaffPhoto: jest.fn<() => Promise<void>>().mockRejectedValue(new Error('offline')),
    updateStaff: jest.fn(),
  };
  await act(async () =>
    root.render(
      h(StaffProfileSection, {
        salon,
        staffId: person.id,
        api: api as unknown as BusinessApi,
        t,
        onSaved,
        onRenamed,
      }),
    ),
  );
  expect(texts()).toContain('AN');
  await press(p.photoAdd);
  expect(api.setStaffPhoto).toHaveBeenCalledTimes(1);
  expect(texts()).toContain(t.error.network);
  expect(texts()).toContain('AN');
  expect(images()).toHaveLength(0);
  expect(texts()).not.toContain(p.photoSaved);
  await press(p.edit);
  change(p.name, '  \u00a0 ');
  await press(p.save);
  expect(control(p.name)['aria-invalid']).toBe(true);
  expect(texts().some((text) => text.includes(p.noName))).toBe(true);
  await press(p.cancel);
  await press(p.edit);
  expect(control(p.name).value).toBe(person.displayName);
  expect(control(p.name)['aria-invalid']).toBeFalsy();
  expect(api.updateStaff).not.toHaveBeenCalled();
  expect(onRenamed).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
});

it('keeps consent and the edited representative when correcting a whitespace-only legal name', async () => {
  const api = {
    sellers: async () => [seller],
    sellerProfile: async () => data,
    submitSellerProfile: jest.fn<BusinessApi['submitSellerProfile']>().mockResolvedValue(data),
  };
  await act(async () =>
    root.render(
      h(SellerProfileCard, { api: api as unknown as BusinessApi, salon, t, subtitle: 'Shop' }),
    ),
  );
  await press(s.title);
  change(s.fields.representative, 'Ada Nowak');
  change(s.fields.legalName, ' \u00a0 ');
  await press('checkbox');
  await press(s.submitForReview);
  expect(api.submitSellerProfile).not.toHaveBeenCalled();
  expect(control(s.fields.legalName)['aria-invalid']).toBe(true);
  change(s.fields.legalName, 'Studio Nova');
  expect(control(s.fields.legalName)['aria-invalid']).toBeFalsy();
  await press(s.submitForReview);
  expect(api.submitSellerProfile).toHaveBeenCalledWith(
    'org',
    'shop',
    expect.objectContaining({
      legalName: 'Studio Nova',
      representative: 'Ada Nowak',
      acceptAgreement: true,
    }),
  );
  expect(texts()).toContain(s.saved);
});
