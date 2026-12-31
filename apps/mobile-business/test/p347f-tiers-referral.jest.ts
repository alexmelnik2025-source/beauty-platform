import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, BusinessApi, type LoyaltyTiers, type ReferralSettings } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { referralWords } from '../src/referralWords';
import { ReferralScreen } from '../src/screens/ReferralScreen';
import { TiersSection } from '../src/screens/TiersSection';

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

const l = t.loyalty;
const refresh = t.day.refresh + ' · ' + l.tiers;
const empty: LoyaltyTiers = { basis: 'visits', periodDays: 365, tiers: [] };
const hasControl = (label: string) => [...mounted].some((p) => p.accessibilityLabel === label);

function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const props = { api, t, locale: 'pl' as const, salon: { ...salon } };
  return {
    tiers: jest.spyOn(api, 'loyaltyTiers'),
    saveTiers: jest.spyOn(api, 'saveLoyaltyTiers'),
    referral: jest.spyOn(api, 'referral'),
    saveReferral: jest.spyOn(api, 'saveReferral'),
    openTiers: () =>
      act(async () =>
        root.render(createElement(TiersSection, { ...props, open: true, onOpen: jest.fn() })),
      ),
    openReferral: () =>
      act(async () => root.render(createElement(ReferralScreen, { ...props, onBack: jest.fn() }))),
  };
}

it('distinguishes a missing tier list from an empty one and lets the owner add and cancel the first tier', async () => {
  const { tiers, saveTiers, openTiers } = setup();
  tiers
    .mockResolvedValueOnce({ basis: 'visits', periodDays: 365 } as LoyaltyTiers)
    .mockResolvedValueOnce(empty);
  await openTiers();
  expect(hasText(t.error.network)).toBe(true);
  expect(hasText(l.tiersNone)).toBe(false);
  expect(hasControl(l.tiersSave)).toBe(false);
  await press(refresh);
  expect(tiers.mock.calls).toEqual([['org'], ['org']]);
  expect(hasControl(refresh)).toBe(false);
  expect(hasText(l.tiersNone)).toBe(true);
  await press(l.tierAdd);
  const name = fill(l.tierName, { n: '1' });
  expect(hasText(l.tiersNone)).toBe(false);
  expect(control(name).value).toBe('');
  await press(l.tiersSave);
  expect(control(name).accessibilityHint).toBe(fill(l.tiersProblem.name, { n: '1' }));
  await press(l.cancel);
  expect(hasControl(name)).toBe(false);
  expect(hasText(l.tiersNone)).toBe(true);
  expect(saveTiers).not.toHaveBeenCalled();
});

it('blocks tier edits on a denied read and keeps the edited period through a failed save', async () => {
  const { tiers, saveTiers, openTiers } = setup();
  tiers.mockRejectedValueOnce(new ApiError(403, 'Forbidden')).mockResolvedValueOnce(empty);
  await openTiers();
  expect(hasText(t.error.generic)).toBe(true);
  expect(hasControl(l.tierAdd)).toBe(false);
  expect(hasControl(l.tiersSave)).toBe(false);
  await press(refresh);
  act(() => control(l.tierPeriod).onChangeText!('90'));
  const updated = { ...empty, periodDays: 90 };
  saveTiers.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(updated);
  await press(l.tiersSave);
  expect(hasText(t.error.network)).toBe(true);
  expect(hasText(l.tiersSaved)).toBe(false);
  expect(control(l.tierPeriod).value).toBe('90');
  await press(l.tiersSave);
  expect(saveTiers.mock.calls).toEqual([
    ['org', updated],
    ['org', updated],
  ]);
  expect(hasText(l.tiersSaved)).toBe(true);
  expect(hasText(t.error.network)).toBe(false);
  expect(hasControl(l.cancel)).toBe(false);
});

it('recovers from denied referral access without silently filling in a missing reward', async () => {
  const { referral, saveReferral, openReferral } = setup();
  const partial: Partial<ReferralSettings> = { ...settings };
  delete partial.rewardGrosze;
  referral
    .mockRejectedValueOnce(new ApiError(403, 'Forbidden'))
    .mockResolvedValueOnce(partial as ReferralSettings);
  await openReferral();
  expect(hasText(t.error.generic)).toBe(true);
  expect(hasControl(w.toggle)).toBe(false);
  expect(hasControl(t.happyHours.save)).toBe(false);
  await press(t.retry);
  expect(referral).toHaveBeenCalledTimes(2);
  expect(hasControl(t.retry)).toBe(false);
  expect(control(reward).value).toBe('');
  await press(t.happyHours.save);
  expect(control(reward).accessibilityHint).toBe(w.badReward);
  expect(saveReferral).not.toHaveBeenCalled();
  act(() => control(reward).onChangeText!('14,05'));
  saveReferral.mockResolvedValueOnce({ ...settings, version: 4, rewardGrosze: 1405 });
  await press(t.happyHours.save);
  expect(saveReferral.mock.calls).toEqual([
    ['org', { enabled: true, friendPercent: 17, rewardGrosze: 1405, version: 3 }],
  ]);
  expect(hasText(w.saved)).toBe(true);
});

it('keeps the edited switch and original version when referral write permission is denied', async () => {
  const { referral, saveReferral, openReferral } = setup();
  referral.mockResolvedValueOnce(settings);
  saveReferral
    .mockRejectedValueOnce(new ApiError(403, 'Forbidden'))
    .mockResolvedValueOnce({ ...settings, enabled: false, version: 4 });
  await openReferral();
  await press(w.toggle);
  await press(t.happyHours.save);
  expect(hasText(t.error.generic)).toBe(true);
  expect(hasText(w.saved)).toBe(false);
  expect(control(w.toggle)['aria-checked']).toBe(false);
  expect(saveReferral).toHaveBeenCalledTimes(1);
  await press(t.happyHours.save);
  const terms = { enabled: false, friendPercent: 17, rewardGrosze: 1250, version: 3 };
  expect(saveReferral.mock.calls).toEqual([
    ['org', terms],
    ['org', terms],
  ]);
  expect(hasText(t.error.generic)).toBe(false);
  expect(hasText(w.saved)).toBe(true);
});
