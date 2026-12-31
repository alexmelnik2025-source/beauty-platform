import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type CustomerDetail } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ClientScreen } from '../src/screens/ClientScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Props = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  value?: string;
  onChangeText?: (value: string) => void;
  style?: unknown;
  busy?: boolean;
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
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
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
const salon: SalonChoice = {
  role: 'manager',
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Studio',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
};
function card(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a',
    name: 'Anna',
    phone: null,
    email: null,
    note: 'old',
    tags: [],
    version: 4,
    marketingConsent: null,
    visits: [],
    summary: {},
    products: { purchases: [], totals: [] },
    ...overrides,
  } as unknown as CustomerDetail;
}
function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'customer').mockResolvedValue(card());
  const write = jest.spyOn(api, 'updateCustomerNotes');
  jest.spyOn(api, 'customerTags').mockResolvedValue({ tags: [] });
  jest.spyOn(api, 'permissions').mockRejectedValue(new Error());
  jest.spyOn(api, 'guardClient').mockRejectedValue(new Error());
  jest.spyOn(api, 'loyaltyAccount').mockRejectedValue(new Error());
  const open = async (id = 'a') =>
    act(async () =>
      root.render(
        createElement(ClientScreen, {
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
  return { read, write, open };
}
const texts = () => [...mockVisible].map((p) => p.children);
const button = (label: string) => [...mockVisible].find((p) => p.label === label)!;
const field = (label: string) => [...mockVisible].find((p) => p.accessibilityLabel === label)!;
async function edit() {
  await act(async () => button(t.clients.edit).onPress!());
  expect(field(t.clients.tags).value).toBe('');
  await act(async () => field(t.clients.note).onChangeText!(' new '));
}
it('stacks identity at 320px and 200% and omits contact actions without a phone or email', async () => {
  await setup().open();
  expect([...mockVisible].some((p) => p.label?.startsWith(t.visit.call))).toBe(false);
  expect(button(t.visit.sms)).toBeUndefined();
  expect(texts()).toContain(t.clients.noVisits);
  expect(
    [...mockVisible].some(
      (p) => Array.isArray(p.style) && p.style.some((s) => s?.flexDirection === 'column'),
    ),
  ).toBe(true);
});
it('retries an empty response and renders the card without history sections', async () => {
  const { open, read } = setup();
  read
    .mockResolvedValueOnce(null as unknown as CustomerDetail)
    .mockResolvedValueOnce(card({ summary: null, visits: null, products: null }));
  await open();
  await act(async () => button(t.day.refresh).onPress!());
  expect(texts()).toContain('Anna');
  expect(texts()).toContain(t.clients.noVisits);
});
it('keeps valid visits alongside missing rows and incomplete purchases', async () => {
  const { open, read } = setup();
  read.mockResolvedValue(
    card({
      visits: [
        null,
        {
          id: 'v',
          locationId: 'loc',
          status: 'completed',
          start: '2025-01-01',
          serviceName: 'Cut',
          staffName: 'Eva',
        },
      ],
      products: { purchases: [null] },
    }),
  );
  await open();
  expect(texts().flat()).toContain('Cut');
});
it('submits once per double tap and preserves the draft for retry', async () => {
  const { open, write } = setup();
  write.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(card({ note: 'new' }));
  await open();
  await edit();
  const press = button(t.clients.save).onPress!;
  await act(async () => {
    press();
    press();
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith('org', 'a', 4, 'new', []);
  expect(field(t.clients.note).value).toBe(' new ');
  await act(async () => button(t.clients.save).onPress!());
  expect(write).toHaveBeenCalledTimes(2);
  expect(texts()).toContain(t.clients.saved);
});
it('keeps the editor open for an empty save response', async () => {
  const { open, write } = setup();
  write.mockResolvedValueOnce(null as unknown as CustomerDetail);
  await open();
  await edit();
  await act(async () => button(t.clients.save).onPress!());
  expect(field(t.clients.note)?.value).toBe(' new ');
  expect(button(t.clients.save).busy).toBe(false);
});
it('ignores a late note save after navigating to another client', async () => {
  const { open, write, read } = setup();
  let resolve!: (value: CustomerDetail) => void;
  write.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await open();
  await edit();
  await act(async () => {
    button(t.clients.save).onPress!();
  });
  read.mockResolvedValue(card({ id: 'b', name: 'Eva' }));
  await open('b');
  await act(async () => resolve(card({ note: 'new' })));
  expect(texts()).toContain('Eva');
  expect(texts()).not.toContain('Anna');
  expect(texts()).not.toContain(t.clients.saved);
});
