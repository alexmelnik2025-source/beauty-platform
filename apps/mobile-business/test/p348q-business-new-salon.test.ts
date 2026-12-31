import { act, createElement, useState, useImperativeHandle, type Ref, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { NewSalonScreen, type PendingOrganization } from '../src/screens/NewSalonScreen';
import { warsaw } from './salonCountries';

type Input = {
  accessibilityLabel: string;
  accessibilityHint?: string;
  'aria-invalid': boolean;
  'aria-describedby': string;
  ref: Ref<{ focus(): void }>;
  editable: boolean;
  value: string;
  onChangeText(text: string): void;
};
const inputs = new Map<string, Input>();
const choices = new Map<string, unknown>();
const alerts = new Map<string, ReactNode>();
const focus = vi.fn();
let busy: boolean;
let error: ReactNode;
let submit: () => Promise<void>;
const t = DICTIONARIES.ru;
const n = t.newSalon;
const s = t.salon;
function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('../src/FormScrollView', () => ({
  FormGroup: container,
  FormScrollView: (props: { children: ReactNode }) => {
    alerts.clear();
    error = null;
    return props.children;
  },
}));
vi.mock('../src/useSalonCountries', () => ({
  useSalonCountries: () => ({ countries: [warsaw], options: [] }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: object) => styles },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: container,
  Text: ({ role, nativeID, children }: { role: string; nativeID: string; children: ReactNode }) => {
    if (role === 'alert') alerts.set(nativeID, children);
    return null;
  },
  TextInput: (input: Input) => {
    useImperativeHandle(input.ref, () => ({ focus: () => focus(input.accessibilityLabel) }));
    inputs.set(input.accessibilityLabel, input);
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: container,
  Heading: () => null,
  ErrorText: ({ children }: { children: ReactNode }) => {
    error = children;
    return null;
  },
  Pressable: ({ accessibilityLabel, style }: { accessibilityLabel: string; style: unknown }) => {
    choices.set(accessibilityLabel, style);
    return null;
  },
  Button: ({
    label,
    onPress,
    busy: pending,
  }: {
    label: string;
    onPress: typeof submit;
    busy: boolean;
  }) => {
    if (label === n.create) {
      submit = onPress;
      busy = pending;
    }
    return null;
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  inputs.clear();
  choices.clear();
  focus.mockClear();
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const company = { id: 'org', role: 'owner', name: 'Studio' };
function setup() {
  const me = vi
    .fn(async () => ({ organizations: [company] }))
    .mockResolvedValueOnce({ organizations: [] });
  const createOrganization = vi.fn(async () => company);
  const createLocation = vi.fn(async () => ({ id: 'location' }));
  const locations = vi.fn(async (): Promise<unknown[]> => []);
  const api = { me, createOrganization, createLocation, locations } as unknown as BusinessApi;
  const onCreated = vi.fn();
  function Screen() {
    const [organization, setOrganization] = useState<PendingOrganization | null>(null);
    return createElement(NewSalonScreen, {
      api,
      t,
      locale: 'ru',
      organization,
      onOrganizationCreated: setOrganization,
      onCreated,
      onBack: vi.fn(),
    });
  }
  act(() => root.render(createElement(Screen)));
  return { me, createOrganization, createLocation, locations, onCreated };
}
function edit(label: string, text: string) {
  act(() => inputs.get(label)!.onChangeText(text));
}

function expectProblem(label: string, message: string) {
  const field = inputs.get(label)!;
  expect(focus).toHaveBeenLastCalledWith(label);
  expect([...inputs.values()].filter((input) => input['aria-invalid'])).toEqual([field]);
  expect(field.accessibilityHint).toBe(message);
  expect(alerts.size).toBe(1);
  expect(alerts.get(field['aria-describedby'])).toEqual(['! ', message]);
}

it('guides an empty form through required fields at 320px with 200% text', async () => {
  const f = setup();
  for (const label of [t.salonCountry.company, t.salonCountry.location, t.salonCountry.zone]) {
    expect(choices.get(s.choiceChange + ': ' + label)).toContainEqual(
      expect.objectContaining({ flexDirection: 'column', alignItems: 'stretch' }),
    );
  }
  for (const [label, message, value] of [
    [n.orgName, n.badOrgName, company.name],
    [s.address, s.badAddress, 'Rynek 1'],
    [s.city, s.badCity, 'Łódź'],
    [s.postalCode, n.badPostalCodePl, '90001'],
  ] as const) {
    await act(submit);
    expectProblem(label, message);
    edit(label, value);
    expect(alerts.size).toBe(0);
  }
  expect(f.me).not.toHaveBeenCalled();
  await act(submit);
  expect(f.createLocation).toHaveBeenCalledWith(
    company.id,
    expect.objectContaining({ name: company.name, postalCode: '90-001' }),
  );
  expect(f.onCreated).toHaveBeenCalledTimes(1);
});

function fill() {
  edit(n.orgName, company.name);
  edit(s.address, 'Rynek 1');
  edit(s.city, 'Łódź');
  edit(s.postalCode, '90001');
}

it('routes identical name errors to the correct stage and retries only the rejected step', async () => {
  const f = setup();
  fill();
  const invalid = new ApiError(422, 'invalid', 'INVALID_FIELD', [
    { path: 'name', message: 'invalid' },
  ]);
  f.createOrganization.mockRejectedValueOnce(invalid);
  f.createLocation.mockRejectedValueOnce(invalid);
  f.me.mockResolvedValueOnce({ organizations: [] });
  await act(submit);
  expectProblem(n.orgName, n.badOrgName);
  expect(f.createLocation).not.toHaveBeenCalled();
  edit(n.orgName, 'Studio Plus');
  f.createOrganization.mockResolvedValueOnce({ ...company, name: 'Studio Plus' });
  await act(submit);
  expectProblem(n.locationName, n.badLocationName);
  expect(inputs.get(n.orgName)).toMatchObject({ editable: false, value: 'Studio Plus' });
  expect(f.onCreated).not.toHaveBeenCalled();
  edit(n.locationName, 'Centrum');
  await act(submit);
  expect(f.createOrganization).toHaveBeenCalledTimes(2);
  expect(f.createLocation).toHaveBeenLastCalledWith(
    company.id,
    expect.objectContaining({ name: 'Centrum', addressLine: 'Rynek 1' }),
  );
  expect(f.onCreated).toHaveBeenCalledTimes(1);
});

it('locks the form during duplicate taps and retries a failed write after checking for a salon', async () => {
  const f = setup();
  fill();
  let fail!: (reason: Error) => void;
  f.createLocation.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  let pending!: Promise<void>;
  await act(async () => {
    pending = submit();
    await submit();
  });
  expect(busy).toBe(true);
  expect([...inputs.values()].every((input) => !input.editable)).toBe(true);
  expect(f.me).toHaveBeenCalledTimes(1);
  expect(f.createLocation).toHaveBeenCalledTimes(1);
  await act(async () => {
    fail(new TypeError('offline'));
    await pending;
  });
  expect(error).toBe(t.error.network);
  expect(busy).toBe(false);
  expect(inputs.get(s.address)).toMatchObject({ editable: true, value: 'Rynek 1' });
  expect(f.onCreated).not.toHaveBeenCalled();
  await act(submit);
  expect(error).toBeNull();
  expect(f.locations).toHaveBeenCalledWith(company.id);
  expect(f.createOrganization).toHaveBeenCalledTimes(1);
  expect(f.createLocation).toHaveBeenCalledTimes(2);
  expect(f.createLocation.mock.calls[1]).toEqual(f.createLocation.mock.calls[0]);
  expect(f.onCreated).toHaveBeenCalledTimes(1);
});

it('ignores a late membership reply after leaving the restore screen', async () => {
  vi.stubGlobal('localStorage', {
    ['beauty.business.pendingSalonOrganizations.' + company.id]: '1',
  });
  let resolve!: (value: { organizations: (typeof company)[] }) => void;
  const reply = new Promise<{ organizations: (typeof company)[] }>((done) => {
    resolve = done;
  });
  const me = vi.fn(() => reply);
  const locations = vi.fn(async () => []);
  const onOrganizationCreated = vi.fn();
  const onCreated = vi.fn();
  await act(async () =>
    root.render(
      createElement(NewSalonScreen, {
        api: { signedIn: true, me, locations } as unknown as BusinessApi,
        t,
        locale: 'ru',
        organization: null,
        onOrganizationCreated,
        onCreated,
        onBack: vi.fn(),
      }),
    ),
  );
  expect(me).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  await act(async () => {
    resolve({ organizations: [company] });
    await reply;
  });
  expect(locations).not.toHaveBeenCalled();
  expect(onOrganizationCreated).not.toHaveBeenCalled();
  expect(onCreated).not.toHaveBeenCalled();
});
