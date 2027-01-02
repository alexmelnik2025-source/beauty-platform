import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import type { BusinessApi, Organization } from '../src/api';
import { pl } from '../src/locales/pl';
import { CompanyDetailsScreen } from '../src/screens/CompanyDetailsScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  role?: string;
  value?: string;
  maxLength?: number;
  style?: ViewStyle | ViewStyle[];
  onPress?: () => Promise<void>;
  onChangeText?: (value: string) => void;
};
const mounted = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockLeaf(props: Control) {
  useControl(props);
  return null;
}
function MockView(props: Control) {
  useControl(props);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'android', select: () => ({}) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: MockView,
  Pressable: MockView,
  Text: MockLeaf,
  TextInput: MockLeaf,
  ScrollView: MockView,
  ActivityIndicator: () => null,
}));
jest.mock('../src/FormScrollView', () => ({
  ...jest.requireActual<object>('../src/FormScrollView'),
  FormScrollView: MockView,
  FormGroup: MockView,
}));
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
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const s = pl.settings;
const w = s.legal;
const company: Organization = {
  id: 'org',
  name: 'Studio',
  address: null,
  nip: null,
  registryNumber: null,
  country: 'PL',
  role: 'owner',
  createdAt: '2026-01-01',
};

function openCompany() {
  const updateOrganization = jest.fn<BusinessApi['updateOrganization']>();
  const onSaved = jest.fn();
  act(() =>
    root.render(
      h(CompanyDetailsScreen, {
        company,
        orgId: company.id,
        owner: true,
        t: pl,
        noContact: false,
        api: { updateOrganization } as unknown as BusinessApi,
        onSaved,
        locale: 'pl',
        onBack: jest.fn(),
      }),
    ),
  );
  return { updateOrganization, onSaved };
}

function find(label: string) {
  return [...mounted].find((c) => c.accessibilityLabel === label);
}
function change(label: string, value: string) {
  act(() => find(label)!.onChangeText!(value));
}
async function save() {
  await act(async () => {
    await find(s.save)!.onPress!();
  });
}

it.each(['123-456-78-9', '12345678901', '123456789A', '123.456.78.90'])(
  'rejects malformed NIP %s and drops the error and save action when cleared',
  async (nip) => {
    const { updateOrganization } = openCompany();
    change(w.nip, nip);
    await save();
    expect(updateOrganization).not.toHaveBeenCalled();
    expect(find(w.nip)).toMatchObject({ 'aria-invalid': true, accessibilityHint: w.badNip });
    change(w.nip, '');
    expect(find(w.nip)).toMatchObject({ value: '', 'aria-invalid': false });
    expect([...mounted].some((c) => c.role === 'alert')).toBe(false);
    expect(find(s.save)).toBeUndefined();
  },
);

it('keeps a full-length address at 320px while correcting NIP and reverting KRS to blank', async () => {
  const { updateOrganization } = openCompany();
  const address = 'Ł'.repeat(196) + ' 12A';
  expect(find(w.address)?.maxLength).toBe(200);
  change(w.address, address);
  change(w.krs, '0000000123');
  change(w.nip, '---');
  await save();
  expect(updateOrganization).not.toHaveBeenCalled();
  expect(find(w.address)).toMatchObject({ value: address, 'aria-invalid': false });
  expect(StyleSheet.flatten(find(w.address)?.style)).toMatchObject({ minWidth: 0 });
  change(w.krs, '  ');
  change(w.nip, '012-345 67 89');
  updateOrganization.mockResolvedValueOnce({ ...company, address, nip: '0123456789' });
  await save();
  expect(updateOrganization).toHaveBeenCalledWith(company.id, { address, nip: '0123456789' });
});

it('retries with the revised address after timeout and ignores the late first response', async () => {
  jest.useFakeTimers();
  const { updateOrganization, onSaved } = openCompany();
  let finish!: (value: Organization) => void;
  updateOrganization.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  change(w.address, 'Nowa 1');
  await save();
  expect(find(w.address)).toMatchObject({ editable: false });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
  });
  expect(onSaved).not.toHaveBeenCalled();
  expect(find(w.address)).toMatchObject({ editable: true, value: 'Nowa 1' });
  expect([...mounted].find((c) => c.role === 'alert')?.children).toBe(pl.error.network);
  change(w.address, ' Nowa 12 ');
  expect([...mounted].some((c) => c.role === 'alert')).toBe(false);
  const revised = { ...company, address: 'Nowa 12' };
  updateOrganization.mockResolvedValueOnce(revised);
  await save();
  expect(updateOrganization.mock.calls).toEqual([
    [company.id, { address: 'Nowa 1' }],
    [company.id, { address: 'Nowa 12' }],
  ]);
  expect(onSaved).toHaveBeenCalledWith(revised);
  await act(async () => finish({ ...company, address: 'Nowa 1' }));
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(find(s.save)).toBeUndefined();
});
