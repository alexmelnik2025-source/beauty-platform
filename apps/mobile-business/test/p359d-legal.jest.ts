import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, Location } from '../src/api';
import { DICTIONARIES, pickLocale } from '../src/i18n';
import { LegalScreen } from '../src/screens/LegalScreen';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';

// Keep the screen, its async effects and the draft live. Record mounted controls only.
type Control = {
  children?: ReactNode;
  label?: string;
  role?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  disabled?: boolean;
  onPress?: () => void;
  value?: string;
  multiline?: boolean;
  maxLength?: number;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function MockContainer({ children }: Control) {
  return children;
}
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: object) => styles },
  View: MockContainer,
  Text: MockControl,
  TextInput: MockControl,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Pressable: MockControl,
  ErrorText: MockControl,
  Heading: MockControl,
  Card: MockContainer,
}));
jest.mock('../src/FormScrollView', () => ({
  FormScrollView: MockContainer,
  FormGroup: MockContainer,
}));
jest.mock('../src/screens/CompanyDetailsScreen', () => ({}));
jest.mock('../src/screens/SaveBar', () => ({
  useBackButton: () => undefined,
  useLeaveCheck: () => ({}),
  SaveBar: MockControl,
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
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const templates = {
  bookingTerms: '# Terms\nBase terms',
  privacyPolicy: 'Base privacy',
  missing: [],
};
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  orgName: 'Studio',
  locationName: 'Studio',
  city: 'Warsaw',
  currency: 'PLN',
} as const;
const t = DICTIONARIES.pl;
const w = t.settings.legal;
async function openScreen(
  fields: Partial<Location> = {},
  language = 'pl',
  failure?: 'legalTemplates' | 'organization',
) {
  const location = { country: 'PL', version: 1, ...fields } as Location;
  const api = {
    legalTemplates: jest.fn(async () => templates),
    organization: jest.fn(async () => ({ name: salon.orgName, country: location.country })),
  };
  if (failure) api[failure].mockRejectedValueOnce(new Error('offline'));
  await act(async () => {
    root.render(
      createElement(LegalScreen, {
        api: api as unknown as BusinessApi,
        salon,
        location,
        t: DICTIONARIES[pickLocale(language)],
        locale: pickLocale(language),
        draft: new SalonDraft(settingsForm(location)),
        busy: false,
        blocked: true,
        error: '',
        info: '',
        save: async () => true,
        onBack: jest.fn(),
      }),
    );
  });
  return api;
}

const named = (label: string) =>
  [...controls].find((c) => (c.accessibilityLabel ?? c.label) === label);
async function press(label: string) {
  const control = named(label);
  expect(control?.onPress).toBeDefined();
  expect(control?.disabled).not.toBe(true);
  await act(async () => {
    await control!.onPress!();
  });
}

it('requires both documents outside Poland and leaves the empty editor blank until a template is requested', async () => {
  await openScreen({ country: 'DE', bookingTerms: '  ', privacyPolicy: null });
  expect([...controls]).toContainEqual(
    expect.objectContaining({ role: 'alert', children: w.needTexts }),
  );
  expect(named(t.settings.save)).toBeUndefined();
  expect(named(w.privacy + ': ' + w.write)).toMatchObject({
    accessibilityRole: 'button',
    accessibilityHint: w.privacyHint,
  });
  await press(w.terms + ': ' + w.write);
  expect(named(w.edit)).toBeUndefined();
  await press(w.write);
  expect(named(w.terms)).toMatchObject({ value: '', multiline: true });
  await press(t.salon.useTemplate);
  expect(named(w.terms)?.value).toBe(templates.bookingTerms);
  expect(named(t.salon.useTemplate)).toBeUndefined();
});

it('offers a salon in the USA no ready text: it writes its own', async () => {
  await openScreen({ country: 'US' });
  expect([...controls].some((c) => c.children === t.salonCountry.polishText)).toBe(false);
  await press(w.terms + ': ' + w.write);
  await press(w.write);
  expect(named(w.terms)).toMatchObject({ value: '', multiline: true });
  expect(named(t.salon.useTemplate)).toBeUndefined();
});

it('keeps the full 50,000-character custom policy in the preview and labelled editor', async () => {
  const title = '# Policy\n';
  const body = 'a'.repeat(50_000 - title.length - 3) + 'END';
  const privacyPolicy = title + body;
  await openScreen({ privacyPolicy });
  await press(w.privacy + ': ' + w.own);
  expect([...controls]).toContainEqual(
    expect.objectContaining({ role: 'heading', children: 'Policy' }),
  );
  expect([...controls].some((c) => c.children === body)).toBe(true);
  await press(w.edit);
  expect(named(w.privacy)).toMatchObject({
    accessibilityLabel: w.privacy,
    value: privacyPolicy,
    maxLength: 50_000,
    multiline: true,
  });
});

it('uses Polish screen reader labels, states and hints for an unknown saved language', async () => {
  await openScreen({}, 'zz-ZZ');
  for (const [title, state, hint] of [
    [w.terms, w.base, w.termsHint],
    [w.privacy, w.base, w.privacyHint],
    [w.company, w.filled, w.companyHint],
  ]) {
    expect(named(title + ': ' + state)).toMatchObject({
      accessibilityRole: 'button',
      accessibilityHint: hint,
    });
  }
});

it.each(['legalTemplates', 'organization'] as const)(
  'retries both requests after %s fails while the terms are open',
  async (failure) => {
    const api = await openScreen({}, 'pl', failure);
    expect(named(w.company)?.disabled).toBe(true);
    await press(w.terms);
    expect([...controls].some((c) => c.children === t.error.network)).toBe(true);
    expect(named(w.edit)).toBeUndefined();
    await press(t.retry);
    expect(api.legalTemplates).toHaveBeenNthCalledWith(2, salon.orgId, salon.locationId);
    expect(api.organization).toHaveBeenNthCalledWith(2, salon.orgId);
    expect(named(t.retry)).toBeUndefined();
    expect([...controls].some((c) => c.children === t.error.network)).toBe(false);
    expect([...controls].map((c) => c.children)).toContainEqual(['Base terms']);
    await press(w.edit);
    expect(named(w.terms)?.value).toBe(templates.bookingTerms);
  },
);
