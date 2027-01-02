import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type CustomerDetail } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ClientScreen } from '../src/screens/ClientScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Props = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  value?: string;
  busy?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  style?: StyleProp<ViewStyle>;
  numberOfLines?: number;
  editable?: boolean;
  onLayout?: (e: { nativeEvent: { layout: { height: number } } }) => void;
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
  useWindowDimensions: () => ({ width: 320, fontScale: mockFontScale }),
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
  mockFontScale = 2;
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
function setup(role: SalonChoice['role'] = 'manager') {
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
          salon: { ...salon, role },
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

let mockFontScale = 2;
const longNote = 'Line one.\n'.repeat(99) + 'Final line';
const longName = 'Anna ' + 'Nowak'.repeat(60);

it('retries a failed staff read without exposing hidden fields or counting another salon’s visit', async () => {
  const { customer, open } = setup('staff');
  customer.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({
    ...empty,
    name: '',
    tags: null,
    visits: [
      {
        id: 'other',
        locationId: 'other',
        start: '2025-01-01T10:00:00Z',
        status: 'completed',
        serviceName: 'Haircut',
        staffName: 'Ola',
      },
    ],
  });
  await open();
  expect(texts()).toContain(t.error.network);
  await press(t.day.refresh);
  expect(customer).toHaveBeenCalledTimes(2);
  expect(button(t.day.refresh)).toBeUndefined();
  expect(texts()).toEqual(
    expect.arrayContaining([
      c.notesHidden,
      c.history,
      c.noVisits,
      fill(c.completed, { count: '0' }),
    ]),
  );
  for (const value of [t.error.network, c.noNote, c.upcoming, 'Haircut'])
    expect(texts().flat()).not.toContain(value);
  for (const label of [c.edit, t.visit.sms, t.clientCard.edit])
    expect(button(label)).toBeUndefined();
});

it.each([1, 2])(
  'fits the full identity and multiline note at 320px with fontScale %i',
  async (scale) => {
    mockFontScale = scale;
    const { customer, open } = setup();
    customer.mockResolvedValue({ ...empty, name: longName, note: longNote });
    await open();
    const initials = [...mockVisible].find((item) => item.children === 'AN')!;
    const stretched = () =>
      [...mockVisible].some(
        (item) =>
          StyleSheet.flatten(item.style)?.alignSelf === 'stretch' &&
          StyleSheet.flatten(item.style)?.minWidth === 0,
      );
    expect(stretched()).toBe(scale === 2);
    if (scale === 1) {
      // Browser text autosizing can double the line height without changing fontScale.
      await act(async () => initials.onLayout!({ nativeEvent: { layout: { height: 40 } } }));
    }
    expect(stretched()).toBe(true);
    for (const text of [longName, longNote]) {
      const content = [...mockVisible].find((item) => item.children === text);
      expect(content).toBeDefined();
      expect(content?.numberOfLines).toBeUndefined();
    }
    await press(c.edit);
    expect(input(c.note)).toMatchObject({ value: longNote, multiline: true, maxLength: 1000 });
    await press(c.cancel);
    expect(texts()).toContain(longNote);
  },
);

it('locks a pending clear, keeps blank drafts on failure and clears both fields once on retry', async () => {
  const { api, customer, open } = setup();
  customer.mockResolvedValue({ ...empty, note: longNote, tags: ['VIP'] });
  let fail!: (error: Error) => void;
  const save = jest
    .spyOn(api, 'updateCustomerNotes')
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    )
    .mockResolvedValueOnce({ ...empty, version: 8 });
  await open();
  await press(c.edit);
  await act(async () => {
    input(c.note)!.onChangeText!('   ');
    input(c.tags)!.onChangeText!('');
  });
  const submit = button(c.save)!.onPress!;
  await act(async () => {
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(button(c.save)?.busy).toBe(true);
  for (const label of [c.note, c.tags]) expect(input(label)?.editable).toBe(false);
  await act(async () => fail(new Error()));
  expect(texts()).toContain(t.error.network);
  expect(input(c.note)).toMatchObject({ editable: true, value: '   ' });
  expect(input(c.tags)).toMatchObject({ editable: true, value: '' });
  await press(c.save);
  const args = ['org', 'a', 7, null, []];
  expect(save.mock.calls).toEqual([args, args]);
  expect(input(c.note)).toBeUndefined();
  expect(texts()).toEqual(expect.arrayContaining([c.saved, c.noNote, c.noVisits]));
  for (const old of [longNote, 'VIP', t.error.network]) expect(texts()).not.toContain(old);
});

it('reviews both cards at 320px before merging, and cancel leaves them alone', async () => {
  const { api, customer, open } = setup();
  const phone = '+48600000777';
  const email = 'ada@example.com';
  customer.mockResolvedValue({ ...empty, phone });
  const confirmation = {
    sourceId: 'a',
    targetId: 'b',
    sourceVersion: 7,
    targetVersion: 2,
    phone,
    email,
  };
  jest.spyOn(api, 'mergePreview').mockResolvedValue({
    pairs: [
      {
        keep: {
          id: 'b',
          email,
          name: 'Ada B',
          note: 'Tea',
          vouchers: 2,
          visits: 3,
          bonuses: [{ balance: 301, currency: 'EUR' }],
        },
        move: {
          id: 'a',
          email: null,
          name: 'Ada A',
          note: 'Short',
          vouchers: 0,
          visits: 1,
          bonuses: [],
        },
        confirmation,
      },
    ],
  });
  const merge = jest.spyOn(api, 'mergeCards').mockResolvedValue({ id: 'b' });
  await open();
  expect(texts()).toContain(c.samePhone);
  expect(button(c.mergeConfirm)).toBeUndefined();
  await press(c.mergeCards);
  expect(texts().flat()).toEqual(
    expect.arrayContaining(['Tea', 'Short', email, t.vouchers.title, t.day.bonusTender]),
  );
  await press(c.cancel);
  expect(merge).not.toHaveBeenCalled();
  await press(c.mergeCards);
  await press(c.mergeConfirm);
  expect(merge).toHaveBeenCalledTimes(1);
  expect(merge).toHaveBeenCalledWith('org', 'a', confirmation);
});

it('does not request merge previews for staff even with contacts', async () => {
  const { api, customer, open } = setup('staff');
  customer.mockResolvedValue({ ...empty, phone: '+48600000777' });
  const read = jest.spyOn(api, 'mergePreview');
  await open();
  expect(read).not.toHaveBeenCalled();
  expect(button(c.mergeCards)).toBeUndefined();
});
