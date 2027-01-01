import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  act,
  createContext,
  createElement as h,
  useContext,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { ApiError, type BusinessApi, type Organization } from '../src/api';
import { pl } from '../src/locales/pl';
import { CompanyDetailsScreen } from '../src/screens/CompanyDetailsScreen';
import { companyNumberWords } from '../src/screens/companyNumberWords';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  role?: string;
  nativeID?: string;
  value?: string;
  numberOfLines?: number;
  style?: ViewStyle | ViewStyle[];
  onPress?: () => Promise<void>;
  onChangeText?: (value: string) => void;
  onRequestClose?: () => void;
};
// The bar and the leave dialog have identically labelled save buttons.
const inSheet = createContext(false);
const mounted = new Map<Control, boolean>();
function useControl(props: Control) {
  const sheet = useContext(inSheet);
  useLayoutEffect(() => {
    mounted.set(props, sheet);
    return () => {
      mounted.delete(props);
    };
  }, [props, sheet]);
}
function MockLeaf(props: Control) {
  useControl(props);
  return null;
}
function MockView(props: Control) {
  useControl(props);
  return props.children;
}
function MockModal(props: Control) {
  useControl(props);
  return h(inSheet.Provider, { value: true }, props.children);
}
let hardwareBack: () => boolean;
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'android', select: () => ({}) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  BackHandler: {
    addEventListener: (_: string, handler: () => boolean) => {
      hardwareBack = handler;
      return { remove: jest.fn() };
    },
  },
  View: MockView,
  Pressable: MockView,
  Text: MockLeaf,
  TextInput: MockLeaf,
  Modal: MockModal,
  ScrollView: MockView,
  KeyboardAvoidingView: MockView,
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
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const s = pl.settings;
const w = s.legal;
const back = '‹ ' + s.back;
function open(details: Partial<Organization> = {}, owner = true) {
  const company: Organization = {
    id: 'org',
    name: 'Studio',
    address: null,
    nip: null,
    registryNumber: null,
    country: 'PL',
    role: owner ? 'owner' : 'staff',
    createdAt: '2026-01-01',
    ...details,
  };
  const updateOrganization = jest.fn<BusinessApi['updateOrganization']>();
  const onSaved = jest.fn();
  const onBack = jest.fn();
  act(() =>
    root.render(
      h(CompanyDetailsScreen, {
        company,
        owner,
        orgId: company.id,
        t: pl,
        locale: 'pl',
        noContact: true,
        api: { updateOrganization } as unknown as BusinessApi,
        onSaved,
        onBack,
      }),
    ),
  );
  return { company, updateOrganization, onSaved, onBack };
}
const controls = () => [...mounted.keys()];
function control(label: string, sheet = false) {
  const matches = controls().filter(
    (c) => c.accessibilityLabel === label && mounted.get(c) === sheet,
  );
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function change(label: string, value: string) {
  act(() => control(label).onChangeText!(value));
}
async function press(label: string, sheet = false) {
  await act(async () => {
    await control(label, sheet).onPress!();
  });
}
function expectProblem(label: string, problem: string) {
  const alert = controls().find(
    (c) => c.role === 'alert' && [c.children].flat().join('') === '! ' + problem,
  );
  expect(alert?.nativeID).toBeTruthy();
  expect(control(label)).toMatchObject({
    'aria-invalid': true,
    'aria-describedby': alert?.nativeID,
    accessibilityHint: problem,
  });
}

it('shows missing details and contact guidance without editing rights', () => {
  open({}, false);
  const texts = controls().map((c) => c.children);
  expect(texts).toEqual(expect.arrayContaining(['Studio', w.ownerOnly, w.contact]));
  expect(texts.filter((text) => text === '—')).toHaveLength(3);
  expect(controls().some((c) => c.onChangeText || c.accessibilityLabel === s.save)).toBe(false);
});

it('keeps empty fields optional and sends only the trimmed change at 320px and 200% font scale', async () => {
  const { company, updateOrganization, onBack } = open({ name: '' });
  for (const label of [w.name, w.address, w.nip, w.krs]) {
    const field = control(label);
    expect(field.value).toBe('');
    expect(StyleSheet.flatten(field.style)).toMatchObject({ minWidth: 0 });
  }
  change(w.address, '   ');
  expect(controls().some((c) => c.accessibilityLabel === s.save)).toBe(false);
  change(w.address, '  Nowa 1  ');
  const caption = controls().find((c) => c.children === s.save);
  expect(caption).toBeDefined();
  expect(caption?.numberOfLines).toBeUndefined();
  updateOrganization.mockResolvedValue({ ...company, address: 'Nowa 1' });
  await press(s.save);
  expect(updateOrganization).toHaveBeenCalledWith('org', { address: 'Nowa 1' });
  await press(back);
  expect(onBack).toHaveBeenCalledTimes(1);
});

it('links each validation error to its field and permits clearing only KRS', async () => {
  const { company, updateOrganization } = open({
    address: 'Nowa',
    nip: '1234567890',
    registryNumber: '0000000012',
  });
  change(w.name, ' ');
  change(w.address, '');
  change(w.nip, '');
  change(w.krs, '123');
  await press(s.save);
  expect(updateOrganization).not.toHaveBeenCalled();
  expectProblem(w.name, w.badName);
  expectProblem(w.address, w.badAddress);
  expectProblem(w.nip, w.badNip);
  expectProblem(w.krs, w.badKrs);
  change(w.name, ' Studio ');
  expect(control(w.name)).toMatchObject({
    'aria-invalid': false,
    accessibilityHint: undefined,
    'aria-describedby': undefined,
  });
  expectProblem(w.address, w.badAddress);
  change(w.address, 'Nowa');
  change(w.nip, '987-654 32 10');
  change(w.krs, '');
  updateOrganization.mockResolvedValue({ ...company, nip: '9876543210', registryNumber: null });
  await press(s.save);
  expect(updateOrganization).toHaveBeenCalledWith('org', { nip: '9876543210', registryNumber: '' });
});

it('keeps edits after server validation and network failure, then retries once on a double tap', async () => {
  const { company, updateOrganization, onSaved, onBack } = open();
  updateOrganization
    .mockRejectedValueOnce(
      new ApiError(400, 'invalid', undefined, [{ path: 'nip', message: 'invalid' }]),
    )
    .mockRejectedValueOnce(new Error('offline'));
  change(w.nip, '1234567890');
  await press(s.save);
  expectProblem(w.nip, w.badNip);
  change(w.nip, '9876543210');
  await press(s.save);
  expect(controls().find((c) => c.role === 'alert')?.children).toBe(pl.error.network);
  expect(control(w.nip).value).toBe('9876543210');
  let finish!: (value: Organization) => void;
  updateOrganization.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const save = control(s.save).onPress!;
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(updateOrganization).toHaveBeenCalledTimes(3);
  expect(control(s.save)).toMatchObject({ disabled: true, 'aria-busy': true });
  expect(control(w.nip)).toMatchObject({ editable: false });
  expect(controls().some((c) => c.role === 'alert')).toBe(false);
  act(() => {
    hardwareBack();
  });
  expect(onBack).not.toHaveBeenCalled();
  expect(controls().some((c) => c.onRequestClose)).toBe(false);
  const next = { ...company, nip: '9876543210' };
  await act(async () => finish(next));
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(next);
  expect(controls().some((c) => c.accessibilityLabel === s.save)).toBe(false);
});

it('can cancel Android back, then explicitly discard from the back link', async () => {
  const { onBack, updateOrganization } = open();
  change(w.name, 'New');
  act(() => {
    expect(hardwareBack()).toBe(true);
  });
  expect(controls().map((c) => c.children)).toContain(s.changed.company);
  act(() => control(s.saveAsk).onRequestClose!());
  expect(control(w.name).value).toBe('New');
  expect(onBack).not.toHaveBeenCalled();
  await press(back);
  await press(s.dontSave, true);
  expect(control(w.name).value).toBe('Studio');
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(updateOrganization).not.toHaveBeenCalled();
});

it.each([false, true])(
  'leaves only after a successful sheet save on a mounted screen (unmount: %s)',
  async (unmount) => {
    const { company, onBack, onSaved, updateOrganization } = open();
    change(w.krs, '123');
    await press(back);
    await press(s.save, true);
    expectProblem(w.krs, w.badKrs);
    expect(onBack).not.toHaveBeenCalled();
    expect(updateOrganization).not.toHaveBeenCalled();
    change(w.krs, '0000-000 123');
    await press(back);
    let finish!: (value: Organization) => void;
    updateOrganization.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const save = control(s.save, true).onPress!;
    await act(async () => {
      await Promise.all([save(), save()]);
    });
    expect(updateOrganization).toHaveBeenCalledTimes(1);
    expect(updateOrganization).toHaveBeenCalledWith('org', { registryNumber: '0000000123' });
    act(() => control(s.saveAsk).onRequestClose!());
    expect(control(s.dontSave, true)).toMatchObject({ disabled: true });
    expect(onBack).not.toHaveBeenCalled();
    if (unmount) act(() => root.render(null));
    await act(async () => finish({ ...company, registryNumber: '0000000123' }));
    expect(onSaved).toHaveBeenCalledTimes(unmount ? 0 : 1);
    expect(onBack).toHaveBeenCalledTimes(unmount ? 0 : 1);
  },
);

it('a company in the USA has one optional EIN and never takes a Social Security number', async () => {
  const words = companyNumberWords.pl;
  const { company, updateOrganization } = open({ country: 'US', nip: '5250000000' });
  expect(controls().some((c) => c.accessibilityLabel === w.krs)).toBe(false);
  expect(controls().map((c) => c.children)).toContain(words.einHint);
  // A number saved before the country changed does not stop other changes.
  updateOrganization.mockResolvedValue({ ...company, name: 'New' });
  change(w.name, 'New');
  await press(s.save);
  expect(updateOrganization).toHaveBeenLastCalledWith('org', { name: 'New' });
  change(words.ein, '123-45-6789');
  await press(s.save);
  expectProblem(words.ein, words.einHint);
  change(words.ein, '1234');
  await press(s.save);
  expectProblem(words.ein, words.badEin);
  expect(updateOrganization).toHaveBeenCalledTimes(1);
  change(words.ein, '123456789');
  await press(s.save);
  expect(updateOrganization).toHaveBeenLastCalledWith('org', { nip: '12-3456789' });
});

it('an EU company can clear its VAT number and enter a register number as it is', async () => {
  const words = companyNumberWords.pl;
  const { company, updateOrganization } = open({ country: 'DE', nip: 'DE123456789' });
  updateOrganization.mockResolvedValue(company);
  change(words.vat, 'FR123456789');
  await press(s.save);
  expectProblem(words.vat, words.badVat.replace('{prefix}', 'DE'));
  change(words.vat, '');
  change(words.register, ' HRB 12345 B ');
  await press(s.save);
  expect(updateOrganization).toHaveBeenLastCalledWith('org', {
    nip: '',
    registryNumber: 'HRB 12345 B',
  });
});
