import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { ClientsScreen } from '../src/screens/ClientsScreen';
import { ProfileScreen } from '../src/screens/ProfileScreen';

// Keep only mounted controls, including when a memoized field skips a render.
type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  role?: string;
  nativeID?: string;
  'aria-describedby'?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};
const controls = new Set<Control>();
function mockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: mockControl,
  Text: (props: Control) => {
    mockControl(props);
    return null;
  },
  TextInput: mockControl,
  FlatList: (props: { ListHeaderComponent: ReactNode }) => props.ListHeaderComponent,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Button: mockControl,
  Pressable: mockControl,
  Card: mockControl,
  Heading: () => null,
  ErrorText: (props: Control) => {
    mockControl(props);
    return null;
  },
}));
jest.mock('../src/FormScrollView', () => ({
  FocusedField: jest.requireActual<typeof import('react')>('react').createContext(null),
  FormScrollView: mockControl,
}));
jest.mock('../src/screens/ProfilePhotos', () => ({ Portfolio: () => null }));
jest.mock('../src/screens/ClientFiltersSheet', () => ({ FilterChip: () => null }));
jest.mock('../src/screens/ClientScreen', () => ({
  ClientScreen: mockControl,
  clientReads: () => ({ labels: async () => ({ tags: [] }) }),
  useClientReadRetry: () => false,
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
  const matches = [...controls].filter((p) => p.label === label || p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function press(label: string) {
  const handler = control(label).onPress!;
  return act(async () => {
    handler();
  });
}
function change(label: string, value: string) {
  act(() => control(label).onChangeText!(value));
}
function fieldError(label: string, message: string) {
  const field = control(label);
  expect(field).toMatchObject({ 'aria-invalid': true, 'aria-describedby': expect.any(String) });
  expect([...controls].filter((p) => p.role === 'alert')).toMatchObject([
    { nativeID: field['aria-describedby'], children: ['! ', message] },
  ]);
}

const t = DICTIONARIES.pl;
const k = t.clientCard;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Studio',
  locationName: 'Centre',
  city: 'Warsaw',
  currency: 'PLN',
};
const common = { t, locale: 'pl' as const, onBack: jest.fn() };

async function contacts() {
  const createCustomer = jest.fn(async () => ({ id: 'new' }));
  const customers = jest.fn(async (): Promise<{ id: string; name: string; phone: string }[]> => []);
  const api = {
    createCustomer,
    customers,
    customerSegments: async () => null,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(ClientsScreen, {
        ...common,
        api,
        salon: { ...salon, role: 'owner' },
        timeZone: 'Europe/Warsaw',
      }),
    ),
  );
  await press(k.add);
  return { createCustomer, customers };
}

it('links errors to the first invalid contact, clears them on edit and omits blank email', async () => {
  const { createCustomer } = await contacts();
  for (const label of [k.name, k.phone, k.email])
    expect(control(label)).toMatchObject({ value: '' });
  await press(k.create);
  fieldError(k.name, k.badName);
  change(k.name, ' Ada ');
  await press(k.create);
  fieldError(k.phone, k.badPhone);
  change(k.phone, '123');
  change(k.email, 'ada@');
  await press(k.create);
  fieldError(k.phone, k.badPhone);
  change(k.phone, '600 100 200');
  expect(control(k.phone)).toMatchObject({ 'aria-invalid': false });
  await press(k.create);
  fieldError(k.email, k.badEmail);
  expect(createCustomer).not.toHaveBeenCalled();
  change(k.email, '   ');
  expect(control(k.email)).toMatchObject({ 'aria-invalid': false });
  await press('English');
  await press(k.create);
  expect(createCustomer.mock.calls).toStrictEqual([
    [
      'org',
      { name: 'Ada', phone: '+48600100200', locale: 'en' },
      expect.stringMatching(/^[A-Za-z0-9_-]{8,100}$/),
    ],
  ]);
  expect([...controls]).toContainEqual(expect.objectContaining({ id: 'new', notice: k.created }));
});

it.each(['phone', 'email'] as const)(
  'shows a duplicate %s at the matching field until corrected',
  async (field) => {
    const { createCustomer } = await contacts();
    change(k.name, 'Ada');
    change(k.phone, '600100200');
    change(k.email, 'ada@example.com');
    createCustomer.mockRejectedValueOnce(
      new ApiError(
        409,
        'duplicate',
        field === 'phone' ? 'CUSTOMER_PHONE_EXISTS' : 'CUSTOMER_EMAIL_EXISTS',
      ),
    );
    await press(k.create);
    const message = field === 'phone' ? k.phoneExists : k.emailExists;
    fieldError(k[field], message);
    change(k.name, 'Ada B');
    fieldError(k[field], message);
    change(k[field], field === 'phone' ? '600100201' : 'b@example.com');
    expect(control(k[field])).toMatchObject({ 'aria-invalid': false });
    expect([...controls].filter((p) => p.role === 'alert')).toHaveLength(0);
  },
);

it('blocks double submission and recovers a created client after a lost reply', async () => {
  const { createCustomer, customers } = await contacts();
  change(k.name, 'Ada');
  change(k.phone, '600100200');
  let disconnect!: () => void;
  createCustomer.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        disconnect = () => reject(new OfflineError());
      }),
  );
  const submit = control(k.create).onPress!;
  act(() => {
    submit();
    submit();
  });
  expect(createCustomer).toHaveBeenCalledTimes(1);
  for (const label of [k.name, k.phone, k.email])
    expect(control(label)).toMatchObject({ editable: false });
  expect(control('English')).toMatchObject({ disabled: true });
  await act(async () => disconnect());
  expect([...controls]).toContainEqual(expect.objectContaining({ children: t.error.network }));
  expect(control(k.phone)).toMatchObject({ editable: true, value: '600100200' });
  customers.mockResolvedValueOnce([{ id: 'found', phone: '+48600100200', name: 'Ada' }]);
  await press(k.create);
  expect(customers).toHaveBeenCalledWith('org', '+48600100200');
  expect(createCustomer).toHaveBeenCalledTimes(1);
  expect([...controls]).toContainEqual(expect.objectContaining({ id: 'found', notice: k.created }));
});

it('reuses the create key when a lost reply is followed by an empty search', async () => {
  const { createCustomer } = await contacts();
  change(k.name, 'Ada');
  change(k.phone, '600100200');
  createCustomer
    .mockRejectedValueOnce(new ApiError(409, 'duplicate', 'CUSTOMER_PHONE_EXISTS'))
    .mockRejectedValueOnce(new OfflineError())
    .mockRejectedValueOnce(new ApiError(409, 'duplicate', 'CUSTOMER_PHONE_EXISTS'))
    .mockRejectedValueOnce(new OfflineError());
  await press(k.create);
  await press(k.addAnyway);
  // Both actions remain available after the connection drops.
  await press(k.create);
  await press(k.addAnyway);
  change(k.name, 'Ada B');
  await press(k.addAnyway);
  const keys = createCustomer.mock.calls.map((args: unknown[]) => args[2]);
  expect(keys).toHaveLength(5);
  for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
  expect(keys[1]).toBe(keys[3]);
  expect(keys[0]).toBe(keys[2]);
  expect(new Set(keys).size).toBe(3);
});

const me = { id: 'mine', displayName: 'Ada', languages: ['pl'] };
async function profile() {
  const staff = jest.fn(async () => [{ ...me, id: 'other', languages: ['en'] }, me]);
  const setStaffLanguages = jest.fn(async () => ({ ...me, languages: [] as string[] }));
  const api = { staff, setStaffLanguages } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(ProfileScreen, {
        ...common,
        api,
        salon: { ...salon, role: 'staff' },
        staffId: me.id,
      }),
    ),
  );
  await press(t.newVisit.change);
  return { staff, setStaffLanguages };
}
function status() {
  return [...controls].find((p) => p.role === 'status')?.children;
}

it('sends an empty selection once for the signed-in specialist and locks edits until saved', async () => {
  const { setStaffLanguages } = await profile();
  expect(control(t.profile.save)).toMatchObject({ disabled: true });
  expect(control('Polski')).toMatchObject({ 'aria-checked': true });
  await press('Polski');
  expect(status()).toBe(t.navigation.unsaved);
  let finish!: () => void;
  setStaffLanguages.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ ...me, languages: [] });
      }),
  );
  const submit = control(t.profile.save).onPress!;
  act(() => {
    submit();
    submit();
  });
  expect(setStaffLanguages.mock.calls).toEqual([['org', 'loc', 'mine', []]]);
  expect(control(t.profile.save)).toMatchObject({ busy: true });
  expect(control('English')).toMatchObject({ disabled: true });
  await act(async () => finish());
  expect(status()).toBe(t.profile.saved);
  expect(control('Polski')).toMatchObject({ 'aria-checked': false, disabled: false });
  expect(control(t.profile.save)).toMatchObject({ busy: false, disabled: true });
});

it('keeps unsaved languages after a failed write and read, then retries the same selection', async () => {
  const { staff, setStaffLanguages } = await profile();
  await press('English');
  setStaffLanguages
    .mockRejectedValueOnce(new OfflineError())
    .mockResolvedValueOnce({ ...me, languages: ['pl', 'en'] });
  staff.mockRejectedValueOnce(new OfflineError());
  await press(t.profile.save);
  expect(staff).toHaveBeenCalledTimes(2);
  expect([...controls]).toContainEqual(expect.objectContaining({ children: t.error.network }));
  expect(status()).toBe(t.navigation.unsaved);
  expect(control('English')).toMatchObject({ 'aria-checked': true, disabled: false });
  expect(control(t.profile.save)).toMatchObject({ busy: false, disabled: false });
  await press(t.profile.save);
  const request = ['org', 'loc', 'mine', ['pl', 'en']];
  expect(setStaffLanguages.mock.calls).toEqual([request, request]);
  expect(status()).toBe(t.profile.saved);
  expect([...controls]).not.toContainEqual(expect.objectContaining({ children: t.error.network }));
});

it('accepts a lost save reply when the refreshed profile confirms the selection', async () => {
  const { staff, setStaffLanguages } = await profile();
  await press('Polski');
  setStaffLanguages.mockRejectedValueOnce(new OfflineError());
  staff.mockResolvedValueOnce([{ ...me, languages: [] }]);
  await press(t.profile.save);
  expect(staff).toHaveBeenCalledTimes(2);
  expect(setStaffLanguages).toHaveBeenCalledTimes(1);
  expect(status()).toBe(t.profile.saved);
  expect(control(t.profile.save)).toMatchObject({ disabled: true });
});
