import { act, createElement, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { NewSalonScreen, type PendingOrganization } from '../src/screens/NewSalonScreen';
import { SalonDraft, type StoredSalonEdits } from '../src/screens/SalonDraft';
import { warsaw } from './salonCountries';

type Input = {
  accessibilityLabel: string;
  accessibilityHint?: string;
  'aria-invalid': boolean;
  'aria-describedby': string;
  maxLength: number;
  value: string;
  onChangeText(text: string): void;
};
const inputs = new Map<string, Input>();
const choices = new Map<string, unknown>();
const alerts = new Set<string>();
let submit: () => Promise<void>;
const t = DICTIONARIES.ru;
const n = t.newSalon;
const s = t.salon;
function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('../src/FormScrollView', () => ({ FormGroup: container, FormScrollView: container }));
vi.mock('../src/useSalonCountries', () => ({
  useSalonCountries: () => ({ countries: [warsaw], options: [] }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: object) => styles },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: container,
  Text: ({ role, nativeID }: { role: string; nativeID: string }) => {
    if (role === 'alert') alerts.add(nativeID);
    return null;
  },
  TextInput: (input: Input) => {
    inputs.set(input.accessibilityLabel, input);
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: container,
  Heading: () => null,
  ErrorText: () => null,
  Pressable: ({ accessibilityLabel, style }: { accessibilityLabel: string; style: unknown }) => {
    choices.set(accessibilityLabel, style);
    return null;
  },
  Button: ({ label, onPress }: { label: string; onPress: typeof submit }) => {
    if (label === n.create) submit = onPress;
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
  alerts.clear();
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
function fill() {
  edit(n.orgName, company.name);
  edit(s.address, 'Rynek\n1');
  edit(s.city, 'Łódź');
  edit(s.postalCode, '90001');
}
function expectProblem(label: string, hint: string) {
  const input = inputs.get(label)!;
  expect(input['aria-invalid']).toBe(true);
  expect(input.accessibilityHint).toBe(hint);
  expect(alerts.has(input['aria-describedby'])).toBe(true);
}
it('links blank and overlong fields to their errors and stacks choices at 320px and 200%', async () => {
  const f = setup();
  expect(choices.get(s.choiceChange + ': ' + t.salonCountry.zone)).toContainEqual(
    expect.objectContaining({ flexDirection: 'column' }),
  );
  fill();
  for (const [label, max, hint] of [
    [n.orgName, 120, n.badOrgName],
    [n.locationName, 100, n.badLocationName],
    [s.address, 200, s.badAddress],
    [s.city, 100, s.badCity],
    [s.postalCode, 12, n.badPostalCodePl],
  ] as const) {
    const input = inputs.get(label)!;
    expect(input.maxLength).toBe(max);
    for (const value of label === n.locationName
      ? ['x'.repeat(max + 1)]
      : ['   ', 'x'.repeat(max + 1)]) {
      edit(label, value);
      await act(submit);
      expectProblem(label, hint);
      edit(label, input.value);
      expect(inputs.get(label)!['aria-invalid']).toBe(false);
    }
  }
  expect(f.me).not.toHaveBeenCalled();
});
it('keeps a field error editable and retries a lost reply without duplicating either write', async () => {
  const f = setup();
  fill();
  f.createLocation
    .mockRejectedValueOnce(
      new ApiError(422, 'invalid', 'INVALID_FIELD', [{ path: 'city', message: 'invalid' }]),
    )
    .mockRejectedValueOnce(new TypeError('offline'));
  await act(async () => {
    await Promise.all([submit(), submit()]);
  });
  expectProblem(s.city, s.badCity);
  expect(f.me).toHaveBeenCalledTimes(1);
  edit(s.city, 'Warszawa');
  await act(submit);
  expect(inputs.get(s.city)?.value).toBe('Warszawa');
  expect(f.onCreated).not.toHaveBeenCalled();
  f.locations.mockResolvedValueOnce([
    {
      id: 'loc',
      name: 'Studio',
      city: 'Warszawa',
      addressLine: 'Rynek 1',
      postalCode: '90-001',
      country: 'PL',
    },
  ]);
  await act(submit);
  expect(f.createOrganization).toHaveBeenCalledTimes(1);
  expect(f.createLocation).toHaveBeenCalledTimes(2);
  expect(f.onCreated).toHaveBeenCalledTimes(1);
});
it('recovers a committed organization with a blank response ID before posting its location', async () => {
  const f = setup();
  fill();
  f.createOrganization.mockResolvedValueOnce({ ...company, id: '  ' });
  await act(submit);
  expect(f.createLocation).not.toHaveBeenCalled();
  expect(f.onCreated).not.toHaveBeenCalled();
  await act(submit);
  expect(f.createOrganization).toHaveBeenCalledTimes(1);
  expect(f.createLocation).toHaveBeenCalledWith(
    company.id,
    expect.objectContaining({ name: company.name }),
  );
  expect(f.onCreated).toHaveBeenCalledTimes(1);
});

const salon = {
  city: 'Łódź',
  name: 'Studio',
  languages: ['pl'],
  drinkMenu: [{ id: 'tea', name: 'Tea', photoUrl: null }],
} as Location;
it('keeps valid edits while discarding malformed fields and unknown keys', () => {
  const draft = SalonDraft.restore(salon, {
    city: 'Warszawa',
    name: null,
    languages: {},
    drinkMenu: [null],
    unknown: true,
  } as unknown as StoredSalonEdits);
  expect(draft.edits).toEqual({ city: 'Warszawa' });
  expect(draft.values.name).toBe('Studio');
  expect(draft.values.languages).toEqual(['pl']);
});
it('does not crash on broken originals or lose a valid conflict', () => {
  const draft = SalonDraft.restore(salon, {
    city: 'Warszawa',
    drinkMenu: [],
    originals: { drinkMenu: [null], city: 'Kraków' },
  } as unknown as StoredSalonEdits);
  expect(draft.hasConflict).toBe(true);
  draft.change('city', salon.city);
  expect(draft.hasConflict).toBe(false);
});

it('round-trips valid selections and a pending photo alongside a damaged text field', () => {
  const draft = SalonDraft.restore(salon, null);
  draft.change('languages', ['uk', 'en']);
  draft.change('drinks', ['coffee']);
  draft.change('drinkMenu', [
    { key: 'local', name: 'Coffee', photoUrl: null, photo: { uri: 'file:///coffee.jpg' } },
  ]);
  const restored = SalonDraft.restore(salon, {
    ...draft.storedEdits,
    city: 42,
  } as unknown as StoredSalonEdits);
  expect(restored.edits).toEqual(draft.edits);
  expect(restored.hasConflict).toBe(false);
});
