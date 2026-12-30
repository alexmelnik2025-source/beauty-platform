import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type ReferralSettings } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { referralWords } from '../src/referralWords';
import { ReferralScreen } from '../src/screens/ReferralScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: string;
  role?: string;
  'aria-checked'?: boolean;
  disabled?: boolean;
  value?: string;
  onChangeText?: (text: string) => void;
  onPress?: () => void | Promise<void>;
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
function MockText(props: Control) {
  useControl(props);
  return null;
}
function MockView(props: Control) {
  useControl(props);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: MockView,
  ScrollView: MockView,
  Pressable: MockView,
  Text: MockText,
  TextInput: MockText,
  ActivityIndicator: () => null,
}));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      innerWidth: 320,
      innerHeight: 640,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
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

function control(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function press(label: string) {
  return act(async () => {
    await control(label).onPress!();
  });
}

const settings: ReferralSettings = {
  version: 3,
  enabled: true,
  friendPercent: 17,
  rewardGrosze: 1250,
  loyaltyEnabled: true,
  currency: 'PLN',
  friendsCame: 0,
  bonusesGivenGrosze: 0,
};
const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
  role: 'owner' as const,
};
const t = DICTIONARIES.pl;
const w = referralWords.pl;
const reward = w.otherReward.replace('{currency}', 'zł');
const hasText = (text: string | number) => [...mounted].some((p) => p.children === text);

async function openScreen(data = settings, locale: keyof typeof referralWords = 'pl') {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'referral').mockResolvedValue(data);
  const write = jest.spyOn(api, 'saveReferral');
  const onBack = jest.fn();
  await act(async () =>
    root.render(
      createElement(ReferralScreen, {
        api,
        t: DICTIONARIES[locale],
        locale,
        salon,
        onBack,
      }),
    ),
  );
  return { write, onBack };
}

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'labels custom terms and the switch in %s',
  async (locale) => {
    await openScreen(settings, locale);
    const words = referralWords[locale];
    expect(control(words.toggle)).toMatchObject({
      accessibilityRole: 'switch',
      'aria-checked': true,
    });
    expect(control(words.otherPercent).value).toBe('17');
    expect(control(words.otherReward.replace('{currency}', 'zł')).value).toBe('12,50');
    expect(hasText(0)).toBe(true);
    expect(hasText('0 zł')).toBe(true);
  },
);

it('distinguishes a missing visit count from zero', async () => {
  const partial = { ...settings, friendsCame: null };
  await openScreen(partial as unknown as ReferralSettings);
  expect(hasText('—')).toBe(true);
  expect(hasText('0 zł')).toBe(true);
});

it('hides editing when salon bonuses are off', async () => {
  await openScreen({ ...settings, loyaltyEnabled: false });
  expect(hasText(w.needsLoyalty)).toBe(true);
  expect([...mounted].some((p) => p.accessibilityLabel === t.happyHours.save)).toBe(false);
});

it('validates both fields and retries the edited terms once after a failed write', async () => {
  const { write, onBack } = await openScreen();
  act(() => control(w.otherPercent).onChangeText!('101'));
  await press(t.happyHours.save);
  expect(control(w.otherPercent).accessibilityHint).toBe(w.badPercent);
  act(() => control(w.otherPercent).onChangeText!('22'));
  act(() => control(reward).onChangeText!('0'));
  await press(t.happyHours.save);
  expect(control(reward).accessibilityHint).toBe(w.badReward);
  expect(write).not.toHaveBeenCalled();
  act(() => control(reward).onChangeText!('14,05'));
  await press(w.toggle);
  let fail!: (error: Error) => void;
  write.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  const save = control(t.happyHours.save).onPress!;
  act(() => {
    void save();
    void save();
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(control(w.toggle).disabled).toBe(true);
  await press('‹ ' + t.happyHours.title);
  expect(onBack).not.toHaveBeenCalled();
  await act(async () => fail(new Error('offline')));
  expect(control(reward).value).toBe('14,05');
  const terms = { enabled: false, friendPercent: 22, rewardGrosze: 1405 };
  write.mockResolvedValueOnce({ ...settings, ...terms, version: 4 });
  await press(t.happyHours.save);
  expect(write.mock.calls).toEqual(Array(2).fill(['org', { ...terms, version: 3 }]));
  expect(hasText(w.saved)).toBe(true);
});

it.each([
  [3, 2],
  [3, 3],
  [0, 0],
])(
  'keeps edits without confirming a stale save response from version %i to %i',
  async (previous, version) => {
    const { write } = await openScreen({ ...settings, version: previous });
    write.mockResolvedValueOnce({ ...settings, version });
    act(() => control(reward).onChangeText!('25'));
    await press(t.happyHours.save);
    expect(hasText(w.saved)).toBe(false);
    expect([...mounted].some((p) => p.role === 'alert' && p.children)).toBe(true);
    expect(control(reward).value).toBe('25');
  },
);
