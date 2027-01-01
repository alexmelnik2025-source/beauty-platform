import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { ApiError, BusinessApi, type ReferralSettings } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { referralWords } from '../src/referralWords';
import { ReferralScreen } from '../src/screens/ReferralScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  role?: string;
  'aria-checked'?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
  numberOfLines?: number;
  allowFontScaling?: boolean;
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
let mockBack: () => boolean;
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: {
    addEventListener: (_event: string, handler: () => boolean) => {
      mockBack = handler;
      return { remove: jest.fn() };
    },
  },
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
const settings: ReferralSettings = {
  version: 3,
  enabled: true,
  friendPercent: 17,
  rewardGrosze: 2000,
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
const hasText = (text: string | number) => [...mounted].some((p) => p.children === text);

async function openScreen() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'referral').mockResolvedValue(settings);
  const write = jest.spyOn(api, 'saveReferral');
  const onBack = jest.fn();
  await act(async () =>
    root.render(
      createElement(ReferralScreen, {
        api,
        t,
        locale: 'pl',
        salon,
        onBack,
      }),
    ),
  );
  return { write, onBack };
}

it('allows both option groups to wrap and both zero-counter labels to shrink at 320px and 200% text', async () => {
  const { write } = await openScreen();
  for (const label of [w.discount, w.reward]) {
    const group = control(label);
    expect(group.accessibilityRole).toBe('radiogroup');
    expect(StyleSheet.flatten(group.style)).toMatchObject({
      flexDirection: 'row',
      flexWrap: 'wrap',
    });
  }
  for (const label of [w.friendsCame, w.bonusesGiven]) {
    const text = [...mounted].find((p) => p.children === label)!;
    expect(StyleSheet.flatten(text.style)).toMatchObject({ flexShrink: 1, minWidth: 0 });
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
  }
  expect(hasText(0)).toBe(true);
  expect(hasText('0 zł')).toBe(true);
  expect(hasText('—')).toBe(false);
  expect(write).not.toHaveBeenCalled();
});

it('blocks hardware back during a double-tapped retry and clears the server error on success', async () => {
  const { write, onBack } = await openScreen();
  const url = 'https://example.invalid/' + 'a'.repeat(2048);
  let confirm!: (response: ReferralSettings) => void;
  write.mockRejectedValueOnce(new ApiError(503, url)).mockReturnValueOnce(
    new Promise((resolve) => {
      confirm = resolve;
    }),
  );
  act(() => {
    void control(w.toggle).onPress!();
  });
  await act(async () => {
    await control(t.happyHours.save).onPress!();
  });
  expect([...mounted].find((p) => p.role === 'alert')?.children).toBe(t.error.generic);
  expect([...mounted].some((p) => typeof p.children === 'string' && p.children.includes(url))).toBe(
    false,
  );
  expect(control(w.toggle)['aria-checked']).toBe(false);
  const retry = control(t.happyHours.save).onPress!;
  act(() => {
    void retry();
    void retry();
  });
  expect(mockBack()).toBe(true);
  expect(onBack).not.toHaveBeenCalled();
  expect(hasText(t.error.generic)).toBe(false);
  expect(hasText(w.saved)).toBe(false);
  const terms = { version: 3, enabled: false, friendPercent: 17, rewardGrosze: 2000 };
  expect(write.mock.calls).toEqual([
    ['org', terms],
    ['org', terms],
  ]);
  await act(async () => confirm({ ...settings, enabled: false, version: 4 }));
  expect(hasText(w.saved)).toBe(true);
  expect(control(w.toggle).disabled).toBe(false);
  expect(mockBack()).toBe(true);
  expect(onBack).toHaveBeenCalledTimes(1);
});
