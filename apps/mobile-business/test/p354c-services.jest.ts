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
  accessibilityState?: { checked?: boolean };
  style?: { flexWrap?: string; minHeight?: number };
  role?: string;
  value?: string;
  error?: string;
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
const service: ServiceList[number] = {
  id: 'a',
  name: 'Konsultacja '.repeat(8) + 'VIP!',
  durationMinutes: 5,
  priceGrosze: 0,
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
    createService: jest.fn<BusinessApi['createService']>(),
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
async function press(label: string) {
  const button = find(label)!;
  expect(button.busy || button.disabled).toBeFalsy();
  await act(async () => button.onPress!());
}
async function change(label: string, value: string) {
  await act(async () => find(label)!.onChangeText!(value));
}

it('creates the first free service after correcting only the zero duration and reopens it at 200% font', async () => {
  const { api, mount } = screen([]);
  const created = { ...service, staffIds: [] };
  api.createService.mockResolvedValue(created);
  await mount();
  expect(message(u.none)?.role).toBe('status');
  await press(u.addService);
  await change(u.name, service.name);
  await change(price, '0');
  await change(u.duration, '0');
  await press(u.save);
  expect(find(u.duration)?.error).toBe(u.problem.duration);
  expect(find(price)?.error).toBeUndefined();
  expect(api.createService).not.toHaveBeenCalled();

  await change(u.duration, '5');
  api.services.mockResolvedValue([created]);
  await press(u.save);
  expect(api.createService).toHaveBeenCalledTimes(1);
  expect(api.createService.mock.calls[0]![2]).toMatchObject({
    name: service.name,
    priceGrosze: 0,
    durationMinutes: 5,
  });
  expect(message(u.none)).toBeUndefined();
  expect(find(service.name)?.style).toMatchObject({ flexWrap: 'wrap', minHeight: 44 });
  expect(message(service.name)).toBeDefined();
  await press(service.name);
  await press(u.edit + ': ' + service.name);
  expect(find(u.name)?.value).toBe(service.name);
  expect(find(price)?.value).toBe('0');
  expect(find(u.duration)?.value).toBe('5');
});

it('keeps the only service hidden after a failed restore and returns it to active services on retry', async () => {
  const { api, mount } = screen([service]);
  const hidden = { ...service, active: false, version: 2 };
  api.updateService
    .mockResolvedValueOnce(hidden)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ ...service, version: 3 });
  await mount();
  await press(service.name);
  await press(u.edit + ': ' + service.name);
  await press(u.active);
  await press(u.save);
  expect(api.updateService).toHaveBeenCalledWith('org', 'loc', service.id, {
    version: 1,
    active: false,
  });
  expect(find(service.name)?.accessibilityHint).toContain(u.hidden);
  await press(t.navigation.active);
  expect(find(service.name)).toBeUndefined();
  expect(message(t.navigation.noServices)?.role).toBe('status');
  expect(message(u.none)).toBeUndefined();

  await press(t.navigation.all);
  await press(u.edit + ': ' + service.name);
  expect(find(u.active)?.accessibilityState?.checked).toBe(false);
  await press(u.active);
  api.services.mockResolvedValue([hidden]);
  await press(u.save);
  expect(message(t.error.network)).toBeDefined();
  expect(find(service.name)?.accessibilityHint).toContain(u.hidden);
  expect(find(u.active)?.accessibilityState?.checked).toBe(true);
  await press(u.save);
  expect(api.updateService.mock.calls.slice(1)).toEqual([
    ['org', 'loc', service.id, { version: 2, active: true }],
    ['org', 'loc', service.id, { version: 2, active: true }],
  ]);
  expect(message(t.error.network)).toBeUndefined();
  expect(find(service.name)?.accessibilityHint).toContain('5 min');
  expect(find(service.name)?.accessibilityHint).not.toContain(u.hidden);
  expect(find(t.navigation.active)).toBeUndefined();
});
