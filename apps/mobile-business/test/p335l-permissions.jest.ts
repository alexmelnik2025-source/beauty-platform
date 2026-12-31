import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  Children,
  isValidElement,
  createElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet } from 'react-native';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { PermissionsScreen } from '../src/screens/PermissionsScreen';

type Control = {
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { checked?: boolean };
  children?: ReactNode;
  style?: object;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return Children.toArray(props.children).filter(isValidElement);
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: MockControl,
  Text: MockControl,
}));
jest.mock('../src/ui', () => ({
  Button: MockControl,
  Card: MockControl,
  Pressable: MockControl,
  Heading: MockControl,
  ErrorText: MockControl,
  colors: {},
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: MockControl }));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320, innerHeight: 640 },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const r = t.rights;
const anna = {
  membershipId: 'a',
  user: { name: 'Anna' },
  role: 'staff',
  access: 'specialist',
  status: 'active',
  locationIds: ['loc'],
  version: 1,
  staffCategoryId: null,
  overrides: {},
  permissions: {},
};
const owner = { ...anna, membershipId: 'o', user: { name: 'Ola' }, role: 'owner', access: 'owner' };
const catalog = { me: { role: 'owner', permissions: {} }, permissions: [] };
const edit = r.change + ': Anna';
const find = (label: string) =>
  [...mounted].find((c) => (c.a11yLabel ?? c.accessibilityLabel ?? c.label) === label);
const shows = (text: string) => [...mounted].some((c) => c.children === text);
async function press(label: string, twice = false) {
  const click = find(label)!.onPress!;
  await act(async () => {
    click();
    if (twice) click();
  });
}
async function open(overrides: object = {}) {
  const api = {
    permissions: async () => catalog,
    members: async () => [owner, anna],
    staffCategories: async () => [],
    ...overrides,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(PermissionsScreen, {
        api,
        t,
        onBack: jest.fn(),
        salon: {
          orgId: 'org',
          orgName: 'Studio',
          locationId: 'loc',
          locationName: 'Studio',
          city: 'Warsaw',
          currency: 'PLN',
          role: 'owner',
        },
      }),
    ),
  );
}

it('excludes the sole owner even with an empty permission catalog', async () => {
  await open({ members: async () => [owner] });
  expect(shows(r.noPeople)).toBe(true);
  expect(shows(r.noCategories)).toBe(true);
  expect(find(r.change + ': Ola')).toBeUndefined();
});

it('keeps a manager with no permissions in read-only mode', async () => {
  await open({
    permissions: async () => ({ ...catalog, me: { role: 'manager', permissions: {} } }),
  });
  expect(shows(r.ownerOnly)).toBe(true);
  expect(find(edit)).toBeUndefined();
  expect(find(r.addCategory)).toBeUndefined();
  expect(find(r.allPermissions + ': Anna')).toBeDefined();
});

it('labels and stacks exception choices at 320px and 200% text', async () => {
  await open({
    permissions: async () => ({
      ...catalog,
      permissions: [{ key: 'viewClientContacts', default: false }],
    }),
  });
  await press(edit);
  await press(r.tune);
  for (const name of [r.allow, r.deny, r.asCategory]) {
    const choice = find(r.names.viewClientContacts + ': ' + name);
    expect(choice).toMatchObject({
      accessibilityRole: 'radio',
      accessibilityState: { checked: name === r.asCategory },
    });
    expect(StyleSheet.flatten(choice?.style)).toMatchObject({ width: '100%' });
  }
});

it.each([null, { permissions: [] }, { ...catalog, permissions: [null] }])(
  'allows retry after an incomplete catalog %#',
  async (bad) => {
    const permissions = jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce(bad)
      .mockResolvedValue(catalog);
    await open({ permissions });
    expect(find(edit)).toBeUndefined();
    await press(t.retry, true);
    expect(permissions).toHaveBeenCalledTimes(2);
    expect(find(edit)).toBeDefined();
  },
);

it('ignores a late directory after leaving', async () => {
  let finish!: (value: unknown) => void;
  const members = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  await open({ members });
  await act(async () => root.render(null));
  await open({ members: async () => [owner] });
  await act(async () => finish([anna]));
  expect(shows(r.noPeople)).toBe(true);
  expect(find(edit)).toBeUndefined();
});

it.each(['network', 'partial', 'owner'])(
  'preserves the level and retries one save after %s',
  async (failure) => {
    const save = jest.fn<() => Promise<unknown>>();
    if (failure === 'network') save.mockRejectedValueOnce(new Error('offline'));
    else
      save.mockResolvedValueOnce(
        failure === 'partial' ? { membershipId: 'a' } : { ...owner, membershipId: 'a' },
      );
    save.mockResolvedValue({ ...anna, access: 'reception', version: 2 });
    await open({ setMemberPermissions: save });
    await press(edit);
    await press(r.levels.reception);
    await press(r.save, true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(shows(r.saved)).toBe(false);
    expect(find(r.levels.reception)?.accessibilityState?.checked).toBe(true);
    await press(r.save);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenNthCalledWith(2, 'org', 'a', {
      version: 1,
      access: 'reception',
      staffCategoryId: null,
      overrides: {},
    });
    expect(shows(r.saved)).toBe(true);
  },
);

it.each(['members', 'staffCategories'])(
  'retries a missing %s list instead of showing an empty directory',
  async (key) => {
    const read = jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue([]);
    await open({ [key]: read });
    await press(t.retry);
    expect(read).toHaveBeenCalledTimes(2);
  },
);

it.each([{ overrides: null }, { membershipId: undefined }, { version: null }])(
  'requires usable staff data before editing %#',
  async (fields) => {
    const members = jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce([{ ...anna, ...fields }])
      .mockResolvedValue([anna]);
    await open({ members });
    expect(find(edit)).toBeUndefined();
    await press(t.retry);
    expect(find(edit)).toBeDefined();
  },
);
