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
  style?: { flexWrap?: string; minHeight?: number; flexShrink?: number };
  numberOfLines?: number;
  allowFontScaling?: boolean;
  accessibilityLiveRegion?: string;
  role?: string;
  value?: string;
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
  return typeof props.children === 'string' || typeof props.children === 'number'
    ? null
    : props.children;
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
  View: MockControl,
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
const service: ServiceList[number] = {
  id: 'a',
  name: 'Konsultacja '.repeat(8) + 'VIP1',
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
    deleteService: jest.fn<BusinessApi['deleteService']>(),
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

it('returns to the first-service prompt only after a lost delete reply is reconciled', async () => {
  const { api, mount } = screen([service]);
  let confirm!: (rows: ServiceList) => void;
  api.services.mockResolvedValueOnce([service]).mockReturnValueOnce(
    new Promise((resolve) => {
      confirm = resolve;
    }),
  );
  api.deleteService.mockRejectedValueOnce(new Error('Lost reply'));
  await mount();
  await press(service.name);
  await press(`${u.remove}: ${service.name}`);
  const question = fill(u.removeAsk, { name: service.name });
  expect(message(question)).toBeDefined();
  await press(fill(u.removeConfirm, { name: service.name }));
  expect(api.services).toHaveBeenCalledTimes(2);
  expect(find(service.name)).toBeDefined();
  expect(message(u.none)).toBeUndefined();
  await act(async () => confirm([]));
  expect(api.deleteService).toHaveBeenCalledTimes(1);
  expect(find(service.name)).toBeUndefined();
  expect(message(question)).toBeUndefined();
  expect(message(u.none)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
  expect(message(t.navigation.noServices)).toBeUndefined();
  await press(u.addService);
  expect(find(u.name)?.value).toBe('');
  expect(message(u.none)).toBeUndefined();
});

function parentOf(control: Control) {
  return [...controls].find(
    (c) => Array.isArray(c.children) && c.children.some((child) => child?.props === control),
  );
}

const second = {
  ...service,
  id: 'b',
  name: service.name.slice(0, -1) + '2',
  durationMinutes: 45,
  sortOrder: 2,
};
it('keeps 100-character names distinct and copy actions wrappable at 320px and 200% font', async () => {
  const { mount } = screen([service, second]);
  await mount();
  for (const row of [service, second]) {
    expect(find(row.name)?.style).toMatchObject({ flexWrap: 'wrap', minHeight: 44 });
    const label = message(row.name)!;
    expect(label).toBeDefined();
    expect(parentOf(label)?.style?.flexShrink).toBe(1);
    expect(label.numberOfLines).toBeUndefined();
    expect(label.allowFontScaling).not.toBe(false);
    await press(row.name);
    const action = find(`${u.duplicate}: ${row.name}`)!;
    expect(action).toBeDefined();
    expect(parentOf(action)?.style?.flexWrap).toBe('wrap');
    await press(action.a11yLabel!);
    expect(find(u.duration)?.value).toBe(String(row.durationMinutes));
    expect(find(u.name)?.value).toBe(fill(u.copyName, { name: row.name }).slice(0, 100));
    await press(u.cancel);
  }
});

it('keeps the copy draft after a failed double tap and retries once with the same request key', async () => {
  const { api, mount } = screen([service, second]);
  const copy = { ...second, id: 'c', name: 'Konsultacja VIP3', sortOrder: 3 };
  let fail!: (error: Error) => void;
  api.createService
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    )
    .mockImplementationOnce(async () => {
      api.services.mockResolvedValue([service, second, copy]);
      return copy;
    });
  await mount();
  await press(second.name);
  await press(`${u.duplicate}: ${second.name}`);
  await change(u.name, copy.name);
  const save = find(u.save)!.onPress!;
  await act(async () => {
    save();
    save();
  });
  expect(api.createService).toHaveBeenCalledTimes(1);
  expect(find(u.save)?.busy).toBe(true);
  await act(async () => fail(new Error('Lost reply')));
  expect(message(t.error.network)).toBeDefined();
  expect(find(u.name)?.value).toBe(copy.name);
  expect(find(copy.name)).toBeUndefined();
  await press(u.save);
  expect(api.createService).toHaveBeenCalledTimes(2);
  const [first, retry] = api.createService.mock.calls;
  expect(first).toEqual([
    'org',
    'loc',
    expect.objectContaining({ name: copy.name, durationMinutes: 45 }),
    expect.stringMatching(/.+/),
  ]);
  expect(retry).toEqual(first);
  expect(message(t.error.network)).toBeUndefined();
  expect(message(u.copyTitle)).toBeUndefined();
  expect(message(fill(u.copied, { name: copy.name }))).toBeDefined();
  expect([...controls].filter((c) => c.accessibilityLabel === copy.name)).toHaveLength(1);
  expect(find(second.name)).toBeDefined();
});
