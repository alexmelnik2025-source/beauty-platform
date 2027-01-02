import { lookWords } from '../src/locales/lookWords';
import { act, createElement, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, type TextProps, type ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Locale } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { DICTIONARIES } from '../src/i18n';
import { BusinessMenu } from '../src/screens/BusinessMenu';
import { LanguagePicker } from '../src/screens/LanguagePicker';

type Control = ViewProps & { onPress(): void; a11yLabel?: string; expanded?: boolean };
const { view, text, pressable, button, error, booking } = vi.hoisted(() => ({
  view: vi.fn((props: ViewProps) => props.children),
  text: vi.fn((_props: TextProps) => null),
  pressable: vi.fn((props: Control) => props.children),
  button: vi.fn((_props: Control) => null),
  error: vi.fn((_props: { children: string }) => null),
  booking: vi.fn(() => null),
}));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  ScrollView: view,
  View: view,
  Text: text,
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: view,
  Pressable: pressable,
  Button: button,
  ErrorText: error,
}));
vi.mock('../src/screens/BookingLinkScreen', () => ({ MenuBookingLink: booking }));

const t = DICTIONARIES.en;
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(async () => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function labels() {
  return pressable.mock.calls.map(([props]) => props.accessibilityLabel);
}
function row(name: string) {
  const matches = pressable.mock.calls.filter(([props]) => props.accessibilityLabel === name);
  expect(matches).toHaveLength(1);
  const props = matches[0]![0];
  expect(props.accessibilityRole).toBe('button');
  return props;
}

it('removes owner actions when switching to a specialist and respects partial grants without a profile', async () => {
  const open = vi.fn();
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  async function show(
    role: 'staff' | 'owner',
    hasProfile: boolean,
    grants: Parameters<typeof businessMenuAccess>[1],
  ) {
    vi.clearAllMocks();
    await act(async () =>
      root.render(
        createElement(BusinessMenu, {
          t,
          api,
          locale: 'en',
          onLocale: vi.fn(),
          open,
          onSignOut: vi.fn(),
          salon: {
            orgId: 'org',
            locationId: role,
            role,
            currency: 'PLN',
            city: 'Łódź',
            orgName: 'Studio',
            locationName: 'Studio',
          },
          salonName: 'Studio',
          personName: 'Alex',
          hasProfile,
          canChangeSalon: hasProfile,
          access: businessMenuAccess(role, grants),
          waiting: 137,
          unread: hasProfile ? 101 : NaN,
        }),
      ),
    );
  }
  await show('owner', true, { manageSettings: false });
  expect(booking).toHaveBeenCalled();
  row(t.history.open).onPress();
  row(t.navigation.settings).onPress();
  row(t.waitlist.title).onPress();
  expect(open.mock.calls).toEqual([['history'], ['settings'], ['waitlist']]);
  expect(labels()).not.toContain(t.mySpace.myClients);

  await show('staff', true, null);
  expect(booking).not.toHaveBeenCalled();
  for (const name of [
    t.history.open,
    t.navigation.settings,
    t.waitlist.title,
    t.reports.open,
    t.analysis.open,
    t.businessMenu.teamAndHours,
  ]) {
    expect(labels()).not.toContain(name);
  }
  row(t.schedule.open).onPress();
  row(t.mySpace.myClients).onPress();
  row(t.mySpace.myWaitlist + ', waiting: 137').onPress();
  row(t.notifications.open + ' (99+)').onPress();
  row(t.profile.open).onPress();
  row(t.changeSalon).onPress();
  expect(open.mock.calls).toEqual([
    ['schedule'],
    ['myClients'],
    ['myWaitlist'],
    ['bell'],
    ['profile'],
    ['changeSalon'],
  ]);
  const badges = text.mock.calls.filter(([props]) => props.children === '99+');
  expect(badges).toHaveLength(2);
  for (const [props] of badges) expect(props['aria-hidden']).toBe(true);
  const label = text.mock.calls.find(([props]) => props.children === t.mySpace.myWaitlist)![0];
  expect(StyleSheet.flatten(label.style)).toMatchObject({ flexShrink: 1, flexGrow: 1 });
  expect(label.numberOfLines).toBeUndefined();
  expect(label.allowFontScaling).not.toBe(false);

  await show('staff', false, { viewOwnEarnings: true });
  expect(labels().sort()).toEqual(
    [
      t.notifications.open,
      t.reports.open,
      t.reviews.open,
      t.vouchers.open,
      lookWords.en.look,
    ].sort(),
  );
  row(t.reports.open).onPress();
  expect(open).toHaveBeenCalledWith('reports');
});

it('recovers from an unknown locale and retries a failed choice once at 320px and 200% font scale', async () => {
  const onLocale = vi.fn();
  async function show(props: Partial<ComponentProps<typeof LanguagePicker>> = {}) {
    await act(async () =>
      root.render(createElement(LanguagePicker, { t, locale: 'xx' as Locale, onLocale, ...props })),
    );
  }
  const toggle = () => button.mock.calls.at(-1)![0];
  await show();
  expect(toggle()).toMatchObject({ a11yLabel: t.language + ': Polski', expanded: false });
  await act(async () => toggle().onPress());
  expect(row('PL · Polski').accessibilityState?.selected).toBe(true);
  await act(async () => row('PL · Polski').onPress());
  expect(onLocale).not.toHaveBeenCalled();
  expect(toggle().expanded).toBe(false);

  const uk = 'UA · Українська';
  pressable.mockClear();
  await act(async () => toggle().onPress());
  const choose = row(uk).onPress;
  await act(async () => {
    choose();
    row('EN · English').onPress();
  });
  expect(onLocale.mock.calls).toEqual([['uk']]);
  expect(toggle().expanded).toBe(false);

  const failure = 'Offline';
  await show({ error: failure });
  expect(error.mock.calls.at(-1)![0].children).toBe(failure);
  await act(async () => toggle().onPress());
  pressable.mockClear();
  await show({ error: failure, disabled: true });
  expect(row(uk).accessibilityState?.disabled).toBe(true);
  await act(async () => row(uk).onPress());
  expect(onLocale).toHaveBeenCalledTimes(1);
  pressable.mockClear();
  await show({ error: failure, disabled: false });
  await act(async () => row(uk).onPress());
  expect(onLocale.mock.calls).toEqual([['uk'], ['uk']]);

  vi.clearAllMocks();
  await show({ locale: 'uk', t: DICTIONARIES.uk });
  expect(toggle()).toMatchObject({
    a11yLabel: DICTIONARIES.uk.language + ': Українська',
    expanded: false,
  });
  await act(async () => toggle().onPress());
  expect(error).not.toHaveBeenCalled();
  expect(row(uk)).toMatchObject({
    accessibilityLanguage: 'uk',
    accessibilityState: { selected: true },
  });
  expect(row('PL · Polski').accessibilityState?.selected).toBe(false);
  const group = view.mock.calls.find(([props]) => props.role === 'group')![0];
  expect(group.accessibilityLabel).toBe(DICTIONARIES.uk.language);
  expect(StyleSheet.flatten(group.style)).toMatchObject({ width: '100%' });
});
