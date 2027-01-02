import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  Children,
  isValidElement,
  act,
  createElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import type { BusinessApi, Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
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
  onChangeText?: (text: string) => void;
  contentContainerStyle?: { padding: number };
  style?: object | object[];
  numberOfLines?: number;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
  'aria-hidden'?: boolean;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return Children.toArray(props.children).filter(isValidElement);
}
function MockContainer({ children }: Control) {
  return children;
}
const viewport = { width: 320, height: 640, fontScale: 2, scale: 1 };
jest.mock('react-native', () => ({
  useWindowDimensions: () => viewport,
  StyleSheet: { create: (styles: object) => styles },
  View: MockControl,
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
  FormScrollView: MockControl,
  FormGroup: MockContainer,
}));
jest.mock('../src/screens/CompanyDetailsScreen', () => ({}));
jest.mock('../src/screens/SaveBar', () => ({
  useBackButton: () => undefined,
  useLeaveCheck: () => ({}),
  SaveBar: ({ label, onSave }: { label: string; onSave: () => void }) =>
    createElement(MockControl, { label, onPress: onSave }),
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
  missing: string[] = [],
  failure?: 'legalTemplates' | 'organization',
) {
  const location = { country: 'PL', version: 1, ...fields } as Location;
  const api = {
    legalTemplates: jest.fn(async () => ({ ...templates, missing })),
    organization: jest.fn(async () => ({ name: salon.orgName, country: 'PL' })),
  };
  if (failure) api[failure].mockRejectedValueOnce(new Error('offline'));
  await act(async () => {
    root.render(
      createElement(LegalScreen, {
        api: api as unknown as BusinessApi,
        salon,
        location,
        t: t,
        locale: 'pl',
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

const byText = (text: string) => [...controls].find((c) => c.children === text);
const style = (c: Control) => Object.assign({}, ...[c.style].flat());

// Check the layout constraints exposed to native layout. Jest does not measure glyphs.
function expectScalable(c: Control, width: number, fontScale: number) {
  const box = style(c);
  expect(box.minWidth ?? 0).toBeLessThanOrEqual(width);
  expect(box.width ?? width).toBeLessThanOrEqual(width);
  expect(c.allowFontScaling).not.toBe(false);
  expect(c.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(fontScale);
  expect(c.numberOfLines).toBeUndefined();
}

it('restores the Polish base after clearing custom terms and saving', async () => {
  await openScreen({ bookingTerms: 'Custom terms' });
  await press(w.terms + ': ' + w.own);
  await press(w.edit);
  const editor = named(w.terms)!;
  expect(editor.multiline).toBe(true);
  await act(async () => editor.onChangeText!(' \n '));
  expect(named(t.settings.save)).toBeDefined();
  await press(t.settings.save);
  expect(byText('Custom terms')).toBeUndefined();
  await press(w.edit);
  expect(named(w.terms)?.value).toBe(templates.bookingTerms);
});

it('keeps long numbered terms flexible at 320 px and 200% font scale', async () => {
  const { width, fontScale } = viewport;
  const item = 'Booking conditions '.repeat(2500) + 'END';
  const bookingTerms = '## Rules\n1. ' + item + '\n2. Last condition';
  await openScreen({ bookingTerms });
  const scroll = [...controls].find((c) => c.contentContainerStyle)!;
  const available = width - 2 * scroll.contentContainerStyle!.padding;
  expect(available).toBeGreaterThan(0);
  const row = named(w.terms + ': ' + w.own)!;
  expect(row).toMatchObject({ accessibilityRole: 'button', accessibilityHint: w.termsHint });
  const [words, arrow] = row.children as { props: Control }[];
  expect(style(words!.props)).toMatchObject({ flex: 1, minWidth: 0 });
  expect(arrow!.props['aria-hidden']).toBe(true);
  for (const label of [w.terms, w.termsHint, w.own])
    expectScalable(byText(label)!, available, fontScale);
  await press(row.accessibilityLabel!);
  expect(byText('Rules')?.role).toBe('heading');
  for (const text of [item, 'Last condition']) {
    const paragraph = byText(text)!;
    expectScalable(paragraph, available, fontScale);
    expect(style(paragraph).flex).toBe(1);
  }
  await press(w.edit);
  const editor = named(w.terms)!;
  expectScalable(editor, available, fontScale);
  expect(editor).toMatchObject({ multiline: true, value: bookingTerms });
  expect(style(editor).minWidth).toBe(0);
});

it('announces missing contact details after retrying from the list and keeps own privacy accessible', async () => {
  await openScreen({ privacyPolicy: 'Private' }, ['{KONTAKT}'], 'organization');
  expect(byText(t.error.network)).toBeDefined();
  expect(named(w.company)?.disabled).toBe(true);
  const policy = w.privacy + ': ' + w.own;
  expect(named(policy)?.accessibilityHint).toBe(w.privacyHint);
  await press(t.retry);
  expect(byText(t.error.network)).toBeUndefined();
  expect(named(t.retry)).toBeUndefined();
  expect(byText(w.needCompany)?.role).toBe('alert');
  expect(named(w.company + ': ' + w.fillIn)).toMatchObject({
    accessibilityRole: 'button',
    accessibilityHint: w.companyHint,
    disabled: false,
  });
  expect(named(w.terms)?.accessibilityHint).toBe(w.termsHint);
  await press(policy);
  expect(byText('Private')).toBeDefined();
});
