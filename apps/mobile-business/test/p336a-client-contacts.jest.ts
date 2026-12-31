import { BusinessApi, ApiError, type CustomerDetail, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import type { PublicHours } from '../src/openNow';
import { ClientScreen } from '../src/screens/ClientScreen';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { ClientsNowCard } from '../src/screens/ClientsNowCard';
import type { SalonChoice } from '../src/screens/SalonsScreen';
// Keep only mounted controls and text, including updates from memoized children.
type ElementProps = {
  value?: string;
  editable?: boolean;
  busy?: boolean;
  error?: string;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  a11yLabel?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};
const mockMounted = new Set<ElementProps>();
function mockElement(props: ElementProps) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockMounted.add(props);
    return () => {
      mockMounted.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 844, fontScale: 2, scale: 1 }),
  Pressable: mockElement,
  View: ({ children }: ElementProps) => children,
  Modal: ({ children }: ElementProps) => children,
  ScrollView: ({ children }: ElementProps) => children,
  TextInput: mockElement,
  Text: mockElement,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockElement,
  Pressable: mockElement,
  Heading: mockElement,
  ErrorText: mockElement,
}));

const t = DICTIONARIES.pl;
const date = '2026-12-23';
const timeZone = 'Europe/Warsaw';
const salon: SalonChoice = {
  orgId: 'org',
  orgName: 'Studio',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'owner',
  currency: 'PLN',
};
let root: { render(node: ReactNode): void; unmount(): void };
let api: BusinessApi;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
  api = new BusinessApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(date + 'T09:00:00Z'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const render = (node: ReactNode) => act(async () => root.render(node));
const texts = () =>
  [...mockMounted].map((item) => item.children).filter((value) => typeof value === 'string');
jest.mock('../src/formFields', () => ({ FormField: mockElement }));
const k = t.clientCard;
const client = {
  id: 'a',
  name: 'Anna',
  version: 2,
  locale: 'pl',
  phone: null,
  email: null,
  note: null,
  tags: [],
  marketingConsent: null,
  visits: [],
  summary: { lastVisitAt: null },
  products: { purchases: [], totals: [] },
} as unknown as CustomerDetail;
async function openClient(role: SalonChoice['role']) {
  jest.spyOn(api, 'customer').mockResolvedValue(client);
  jest.spyOn(api, 'permissions').mockRejectedValue(new Error());
  jest.spyOn(api, 'guardClient').mockRejectedValue(new Error());
  jest.spyOn(api, 'loyaltyAccount').mockRejectedValue(new Error());
  jest.spyOn(api, 'customerTags').mockResolvedValue({ tags: [] });
  await render(
    h(ClientScreen, {
      api,
      t,
      salon: { ...salon, role },
      id: 'a',
      locale: 'pl',
      timeZone,
      onBack: jest.fn(),
    }),
  );
}
const button = (label: string) =>
  [...mockMounted].find(
    (p) => p.onPress && [p.label, p.accessibilityLabel, p.a11yLabel].includes(label),
  );
const field = (label: string) =>
  [...mockMounted].find((p) => p.accessibilityLabel === label && p.onChangeText);
const press = (label: string) =>
  act(async () => {
    button(label)!.onPress!();
  });

it.each(['owner', 'manager', 'staff'] as const)(
  'limits contact and privacy actions for %s',
  async (role) => {
    await openClient(role);
    expect(Boolean(button(k.edit))).toBe(role !== 'staff');
    if (role === 'staff') expect(texts()).toContain(t.clients.contactsHidden);
    if (button(t.navigation.more)) await press(t.navigation.more);
    for (const label of [t.clientPrivacy.download, t.clientPrivacy.erase])
      expect(Boolean(button(label))).toBe(role === 'owner');
  },
);
it('validates missing contacts and locks labelled fields during a double save and retry', async () => {
  let reject!: (e: Error) => void;
  const save = jest
    .spyOn(api, 'updateCustomerContacts')
    .mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    )
    .mockResolvedValue({ ...client, phone: '+48600100200', version: 3 });
  await openClient('owner');
  await press(k.edit);
  for (const label of [k.name, k.phone, k.email]) {
    expect(field(label)).toBeDefined();
    const caption = [...mockMounted].find((p) => p.children === label);
    expect(caption).toBeDefined();
    expect(caption?.numberOfLines).toBeUndefined();
    expect(caption?.allowFontScaling).not.toBe(false);
  }
  expect(field(k.email)?.value).toBe('');
  for (const phone of ['', '+0 12345678', '600x100200']) {
    act(() => field(k.phone)!.onChangeText!(phone));
    await press(k.saveEdit);
    expect(field(k.phone)?.error).toBe(k.badPhone);
    expect(save).not.toHaveBeenCalled();
  }
  act(() => field(k.phone)!.onChangeText!('600 100 200'));
  const submit = button(k.saveEdit)!.onPress!;
  act(() => {
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('org', 'a', 2, { phone: '+48600100200' });
  expect(button(k.saveEdit)?.busy).toBe(true);
  for (const label of [k.name, k.phone, k.email]) expect(field(label)?.editable).toBe(false);
  await act(async () =>
    reject(
      new ApiError(400, 'invalid', 'VALIDATION_ERROR', [{ path: 'phone', message: 'invalid' }]),
    ),
  );
  expect(field(k.phone)).toMatchObject({ value: '600 100 200', editable: true, error: k.badPhone });
  await press(k.saveEdit);
  expect(save).toHaveBeenCalledTimes(2);
  expect(texts()).toContain(k.saved);
});
it.each([null, {}, { weekday: 8, intervals: [] }])(
  'does not announce closed for an incomplete weekly row %j',
  async (row) => {
    jest
      .spyOn(api, 'location')
      .mockResolvedValue({ onlineBookingEnabled: true, slug: 'salon' } as Location);
    const closed = { timezone: timeZone, openingHours: [], todayHours: { date, intervals: [] } };
    jest
      .spyOn(api, 'publicHours')
      .mockResolvedValueOnce({ ...closed, openingHours: [row] } as PublicHours)
      .mockResolvedValue(closed);
    await render(h(ClientsNowCard, { api, t, salon: { ...salon }, locale: 'pl', reloads: 1 }));
    expect(texts()).not.toContain(t.clientsNow.closedNow);
    expect(button(t.day.refresh)?.a11yLabel).toBe(t.day.refresh + ': ' + t.clientsNow.label);
    await press(t.day.refresh);
    expect(texts()).toContain(t.clientsNow.closedNow);
  },
);
it('ignores a late contact validation error after leaving and reopening the card', async () => {
  let reject!: (e: Error) => void;
  const save = jest.spyOn(api, 'updateCustomerContacts').mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  await openClient('owner');
  await press(k.edit);
  act(() => field(k.phone)!.onChangeText!('600 100 200'));
  await press(k.saveEdit);
  expect(save).toHaveBeenCalledTimes(1);
  await render(null);
  await openClient('owner');
  await press(k.edit);
  await act(async () => reject(new ApiError(409, 'duplicate', 'CUSTOMER_PHONE_EXISTS')));
  expect(field(k.phone)?.value).toBe('');
  expect(field(k.phone)?.error).toBeUndefined();
});
