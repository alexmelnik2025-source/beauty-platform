import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type CustomerDetail } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ClientScreen } from '../src/screens/ClientScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Props = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: string;
  value?: string;
  busy?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  style?: unknown;
};
const mockVisible = new Set<Props>();
function mockItem(props: Props) {
  const React = jest.requireActual<typeof import('react')>('react');
  React.useEffect(() => {
    mockVisible.add(props);
    return () => {
      mockVisible.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: mockItem,
  TextInput: mockItem,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: mockItem,
  ScrollView: mockItem,
  Pressable: mockItem,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockItem,
  Pressable: mockItem,
  Disclosure: mockItem,
}));

let root: { render(node: ReactNode): void; unmount(): void };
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
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.pl;
const c = t.clients;
const salon: SalonChoice = {
  role: 'manager',
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Studio',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
};
const empty: CustomerDetail = {
  id: 'a',
  name: 'Anna',
  version: 7,
  createdAt: '2020-01-01T00:00:00Z',
  locale: 'pl',
  phone: null,
  email: null,
  birthday: null,
  anonymizedAt: null,
  marketingConsent: null,
  note: null,
  tags: [],
  visits: [],
  products: { purchases: [], totals: [] },
  summary: {
    completed: 0,
    noShow: 0,
    cancelledByClient: 0,
    cancelledBySalon: 0,
    upcoming: 0,
    firstVisitAt: null,
    lastVisitAt: null,
    rhythmDays: null,
    favoriteService: null,
    favoriteStaff: null,
    paid: [],
    tips: [],
    discounts: [],
    usualPayment: null,
    ratings: null,
  },
};
function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const customer = jest.spyOn(api, 'customer').mockResolvedValue(empty);
  jest.spyOn(api, 'customerTags').mockResolvedValue({ tags: [] });
  jest.spyOn(api, 'permissions').mockRejectedValue(new Error());
  jest.spyOn(api, 'guardClient').mockRejectedValue(new Error());
  jest.spyOn(api, 'loyaltyAccount').mockRejectedValue(new Error());
  const open = async (id = 'a') =>
    act(async () =>
      root.render(
        createElement(ClientScreen, {
          key: id,
          api,
          t,
          salon,
          id,
          locale: 'pl',
          timeZone: 'Europe/Warsaw',
          onBack: jest.fn(),
        }),
      ),
    );
  return { api, customer, open };
}
const texts = () => [...mockVisible].map((item) => item.children);
const button = (label: string) => [...mockVisible].find((item) => item.label === label);
const input = (label: string) => [...mockVisible].find((item) => item.accessibilityLabel === label);
async function press(label: string) {
  await act(async () => {
    button(label)!.onPress!();
  });
}

it('shows an editable empty card without future visits or purchases', async () => {
  await setup().open();
  expect(texts()).toEqual(expect.arrayContaining([empty.name, c.noNote, c.noVisits]));
  expect(texts()).not.toContain(c.upcoming);
  expect(texts()).not.toContain(c.notesHidden);
  expect(
    [...mockVisible].some((item) => 'testID' in item && item.testID === 'client-products'),
  ).toBe(false);
  await press(c.edit);
  expect(input(c.note)?.value).toBe('');
  expect(input(c.tags)?.value).toBe('');
});

it('keeps the card usable with a partial summary and missing customer tags', async () => {
  const { customer, open } = setup();
  customer.mockResolvedValue({
    ...empty,
    note: 'Quiet visit',
    tags: undefined,
    summary: { lastVisitAt: null },
  } as unknown as CustomerDetail);
  await open();
  expect(texts()).toContain('Quiet visit');
  expect(texts().join(' ')).not.toMatch(/undefined|NaN/);
  await press(c.edit);
  expect(input(c.note)?.value).toBe('Quiet visit');
  expect(input(c.tags)?.value).toBe('');
});

it('reveals every past visit once through the labelled history button at 320px and 200% font', async () => {
  const { customer, open } = setup();
  const visits = Array.from({ length: 53 }, (_, i) => ({
    id: String(i),
    locationId: 'loc',
    start: new Date(Date.UTC(2020, 0, i + 1)).toISOString(),
    status: 'completed' as const,
    serviceName: 'Service ' + i,
    staffName: 'Ola',
  }));
  customer.mockResolvedValue({ ...empty, visits });
  await open();
  expect([...mockVisible].map((item) => item.style)).toContainEqual([
    expect.objectContaining({ flexDirection: 'row' }),
    expect.objectContaining({ flexDirection: 'column', alignItems: 'flex-start' }),
  ]);
  const more = () =>
    [...mockVisible].find((item) => item.a11yLabel === t.navigation.more + ': ' + c.history);
  const services = () =>
    texts().flatMap((row) => (Array.isArray(row) && row.includes('Ola') ? [row[0]] : []));
  const expected = visits.map((v) => v.serviceName).reverse();
  expect(services()).toEqual(expected.slice(0, 20));
  for (const count of [40, 53]) {
    await act(async () => {
      more()!.onPress!();
    });
    expect(services()).toEqual(expected.slice(0, count));
  }
  expect(more()).toBeUndefined();
  expect(customer).toHaveBeenCalledTimes(1);
});

it('keeps both fields after a failed double tap and announces the successful retry', async () => {
  const { api, open } = setup();
  const update = jest
    .spyOn(api, 'updateCustomerNotes')
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ ...empty, version: 8, note: 'Quiet visit', tags: ['VIP', 'New'] });
  await open();
  await press(c.edit);
  await act(async () => {
    input(c.note)!.onChangeText!(' Quiet visit ');
    input(c.tags)!.onChangeText!('VIP, New');
  });
  const save = button(c.save)!.onPress!;
  await act(async () => {
    save();
    save();
  });
  expect(update).toHaveBeenCalledTimes(1);
  expect(texts()).toContain(t.error.network);
  expect(texts()).not.toContain(c.saved);
  expect(button(c.save)?.busy).toBe(false);
  expect(input(c.note)?.value).toBe(' Quiet visit ');
  expect(input(c.tags)?.value).toBe('VIP, New');
  await press(c.save);
  const payload = ['org', 'a', 7, 'Quiet visit', ['VIP', 'New']];
  expect(update.mock.calls).toEqual([payload, payload]);
  expect(input(c.note)).toBeUndefined();
  expect(texts()).not.toContain(t.error.network);
  expect(texts()).toEqual(expect.arrayContaining(['Quiet visit', 'VIP', 'New']));
  expect([...mockVisible]).toContainEqual(
    expect.objectContaining({ children: c.saved, accessibilityLiveRegion: 'polite' }),
  );
});

it('cancels the old card and ignores its late response after leaving', async () => {
  const { customer, open } = setup();
  let resolve!: (value: CustomerDetail) => void;
  customer
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce({ ...empty, id: 'b', name: 'Ola' });
  await open();
  await open('b');
  expect(customer.mock.calls[0]?.[2]?.aborted).toBe(true);
  await act(async () => resolve(empty));
  expect(texts()).toContain('Ola');
  expect(texts()).not.toContain(empty.name);
});
