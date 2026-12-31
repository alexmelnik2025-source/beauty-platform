import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, type ReactNode, useLayoutEffect } from 'react';
import type { BusinessApi, ServiceList } from '../src/api';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { ServicesScreen } from '../src/screens/ServicesScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityState?: { expanded?: boolean };
  style?: { flexWrap?: string; minHeight?: number };
  role?: string;
  value?: string;
  error?: string;
  placeholder?: string;
  onChangeText?: (value: string) => void;
  onPress?: () => void;
  disabled?: boolean;
  busy?: boolean;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.onPress ? props.children : null;
}
function MockGroup({ children }: Control) {
  return children;
}
let order: string[];
function MockList({
  data,
  renderItem,
  ListHeaderComponent,
  ListFooterComponent,
}: {
  data: { key: string }[];
  renderItem: (row: { item: unknown }) => ReactNode;
  ListHeaderComponent: ReactNode;
  ListFooterComponent: ReactNode;
}) {
  order = data.map((item) => item.key).filter((key) => key.startsWith('service:'));
  return createElement(
    Fragment,
    null,
    ListHeaderComponent,
    ...data.map((item) => createElement(Fragment, { key: item.key }, renderItem({ item }))),
    ListFooterComponent,
  );
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
  View: MockGroup,
  Text: MockControl,
  TextInput: MockControl,
  FlatList: MockList,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Pressable: MockControl,
  Button: MockControl,
  Card: MockGroup,
  ErrorText: MockControl,
  Heading: MockControl,
}));
jest.mock('../src/formFields', () => ({ FormField: MockControl }));
jest.mock('../src/screens/ProfilePhotos', () => ({ ServiceImage: () => null }));
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

const u = t.services;
const price = fill(u.price, { currency: 'zł' });
const first: ServiceList[number] = {
  id: 'a',
  name: 'Masaż',
  durationMinutes: 45,
  priceGrosze: 9050,
  staffIds: ['m'],
  active: true,
  categoryId: null,
  color: null,
  description: null,
  bufferMinutes: 0,
  wishPhotos: false,
  locationId: 'loc',
  sortOrder: 1,
  version: 1,
  createdAt: '2026-01-01T10:00:00Z',
  updatedAt: '2026-01-01T10:00:00Z',
};
const second = { ...first, id: 'b', name: 'Manicure', sortOrder: 2 };
const moved = [
  { ...second, sortOrder: 1 },
  { ...first, sortOrder: 2 },
];
const down = fill(u.down, { name: first.name });
function screen(rows: ServiceList) {
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    orgName: 'Studio',
    locationName: 'Studio',
    city: 'Łódź',
    currency: 'PLN',
    role: 'owner' as const,
  };
  const api = {
    services: jest.fn<BusinessApi['services']>(async () => rows),
    staff: async () => [{ id: 'm', displayName: 'Anna', active: true, sortOrder: 1 }],
    serviceCategories: jest.fn(async () => []),
    staffPrices: async () => ({ prices: [], durations: [] }),
    updateService: jest.fn<BusinessApi['updateService']>(),
    reorderServices: jest.fn<BusinessApi['reorderServices']>(),
  };
  const mount = () =>
    act(async () =>
      root.render(
        createElement(ServicesScreen, {
          salon,
          t,
          locale: 'pl',
          api: api as unknown as BusinessApi,
          onBack: jest.fn(),
        }),
      ),
    );
  return { api, mount };
}
const find = (label: string) =>
  [...controls].find((c) => (c.a11yLabel ?? c.accessibilityLabel ?? c.label) === label);
const message = (text: string) => [...controls].find((c) => c.children === text);
async function press(label: string, times = 1) {
  const button = find(label)!;
  expect(button.busy || button.disabled).toBeFalsy();
  await act(async () => {
    for (let i = 0; i < times; i++) button.onPress!();
  });
}
async function edit() {
  await press(first.name);
  await press(u.edit + ': ' + first.name);
}

it('distinguishes a failed read from a confirmed empty list on retry', async () => {
  const { api, mount } = screen([]);
  api.services.mockRejectedValueOnce(new Error());
  await mount();
  expect(message(t.error.network)).toBeDefined();
  expect(message(u.none)).toBeUndefined();
  await press(t.day.refresh);
  expect(message(u.none)?.role).toBe('status');
  expect(find(u.addService)?.disabled).toBe(false);
  expect(api.serviceCategories).toHaveBeenCalledTimes(1);
});

it.each([
  ['priceGrosze', price, fill(u.ownPrice, { name: 'Anna', currency: 'zł' }), '45 min'],
  ['durationMinutes', u.duration, fill(u.ownDuration, { name: 'Anna' }), '90,50'],
])(
  'omits missing %s from the card and specialist hint and requires correction',
  async (key, label, own, known) => {
    const row = { ...first };
    Reflect.deleteProperty(row, key);
    const { api, mount } = screen([row]);
    await mount();
    const card = find(first.name)!;
    expect(card.style).toMatchObject({ flexWrap: 'wrap', minHeight: 44 });
    expect(card.accessibilityState?.expanded).toBe(false);
    expect(card.accessibilityHint).toContain(known);
    expect(card.accessibilityHint).not.toMatch(/NaN|undefined|null/);
    await edit();
    expect(find(label)?.value).toBe('');
    expect(find(own)?.placeholder ?? '').toBe('');
    await press(u.save);
    expect(find(label)?.error).toBeTruthy();
    expect(api.updateService).not.toHaveBeenCalled();
  },
);

it('keeps the edited price after a failed double tap and saves once on retry', async () => {
  const { api, mount } = screen([first, second]);
  api.updateService
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ ...first, priceGrosze: 12345, version: 2 });
  await mount();
  await edit();
  await act(async () => find(price)!.onChangeText!('123,45'));
  await press(u.save, 2);
  expect(api.updateService).toHaveBeenCalledTimes(1);
  expect(message(t.error.network)).toBeDefined();
  expect(find(price)?.value).toBe('123,45');
  await press(u.save);
  expect(api.updateService).toHaveBeenCalledTimes(2);
  expect(api.updateService).toHaveBeenLastCalledWith('org', 'loc', 'a', {
    version: 1,
    priceGrosze: 12345,
  });
  expect(find(first.name)?.accessibilityHint).toContain('123,45');
  expect(order).toEqual(['service:a', 'service:b']);
  expect(message(t.error.network)).toBeUndefined();
});

it('restores server order after a failed move, then shows the confirmed retry', async () => {
  const { api, mount } = screen([first, second]);
  api.reorderServices.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(moved);
  await mount();
  await press(first.name);
  await press(down);
  expect(message(t.error.network)).toBeDefined();
  expect(order).toEqual(['service:a', 'service:b']);
  await press(down);
  expect(api.reorderServices.mock.calls.map((call) => call[2])).toEqual([
    ['b', 'a'],
    ['b', 'a'],
  ]);
  expect(order).toEqual(['service:b', 'service:a']);
  expect(message(u.orderSaved)?.role).toBe('status');
});

it.each(['success', 'failure'])(
  'does not reload the catalogue after leaving during reorder (%s)',
  async (result) => {
    const { api, mount } = screen([first, second]);
    let finish!: () => void;
    api.reorderServices.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        finish = () => (result === 'success' ? resolve(moved) : reject(new Error()));
      }),
    );
    await mount();
    await press(first.name);
    await press(down);
    await act(async () => root.render(null));
    await act(async () => finish());
    expect(api.services).toHaveBeenCalledTimes(1);
    expect(api.serviceCategories).toHaveBeenCalledTimes(1);
  },
);
