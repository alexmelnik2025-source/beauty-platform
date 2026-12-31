import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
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

function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'referral');
  const write = jest.spyOn(api, 'saveReferral');
  const onBack = jest.fn();
  const open = (orgId = salon.orgId) =>
    act(async () =>
      root.render(
        createElement(ReferralScreen, {
          api,
          t,
          locale: 'pl',
          salon: { ...salon, orgId },
          onBack,
        }),
      ),
    );
  return { read, write, open };
}

it('keeps zero visits visible when the bonus total and currency are omitted', async () => {
  const { read, open } = setup();
  const partial: Partial<ReferralSettings> = { ...settings };
  delete partial.bonusesGivenGrosze;
  delete partial.currency;
  read.mockResolvedValueOnce(partial as ReferralSettings);
  await open();
  expect(hasText(w.friendsCame)).toBe(true);
  expect(hasText(0)).toBe(true);
  expect(hasText(w.bonusesGiven)).toBe(true);
  expect(hasText('—')).toBe(true);
  expect(hasText('0 zł')).toBe(false);
  expect(control('20 zł')).toMatchObject({ accessibilityRole: 'radio', 'aria-checked': true });
});

it('ignores a late response from the previous salon even if the request completes after abort', async () => {
  const { read, open } = setup();
  let resolve!: (data: ReferralSettings) => void;
  read
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce({ ...settings, friendsCame: 8, enabled: false });
  await open();
  const signal = read.mock.calls[0]![1];
  await open('second');
  expect(signal?.aborted).toBe(true);
  await act(async () => resolve(settings));
  expect(hasText(8)).toBe(true);
  expect(control(w.toggle)['aria-checked']).toBe(false);
});

it('restores only the typed discount after a conflict and a failed refresh', async () => {
  const { read, write, open } = setup();
  const fresh = { ...settings, version: 5, enabled: false, friendPercent: 10, rewardGrosze: 3000 };
  read
    .mockResolvedValueOnce(settings)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(fresh);
  write
    .mockRejectedValueOnce(new ApiError(409, '', 'VERSION_CONFLICT'))
    .mockResolvedValueOnce({ ...fresh, version: 6, friendPercent: 23 });
  await open();
  act(() => control(w.otherPercent).onChangeText!('23'));
  await press('10 zł');
  await press(t.happyHours.save);
  expect([...mounted].some((p) => p.accessibilityLabel === t.happyHours.save)).toBe(false);
  await press(t.retry);
  expect(hasText(w.changed)).toBe(true);
  expect(control(w.otherPercent).value).toBe('23');
  expect(control('30 zł')['aria-checked']).toBe(true);
  expect(control(w.toggle)['aria-checked']).toBe(false);
  await press(t.happyHours.save);
  expect(write.mock.calls).toEqual([
    ['org', { version: 3, enabled: true, friendPercent: 23, rewardGrosze: 1000 }],
    ['org', { version: 5, enabled: false, friendPercent: 23, rewardGrosze: 3000 }],
  ]);
  expect(hasText(w.saved)).toBe(true);
});

it('sends one preset change on double tap and unlocks the choices after confirmation', async () => {
  const { read, write, open } = setup();
  read.mockResolvedValueOnce(settings);
  let resolve!: (data: ReferralSettings) => void;
  write.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await open();
  await press('15%');
  const save = control(t.happyHours.save).onPress!;
  act(() => {
    void save();
    void save();
  });
  expect(write.mock.calls).toEqual([
    ['org', { version: 3, enabled: true, friendPercent: 15, rewardGrosze: 2000 }],
  ]);
  expect(control('15%').disabled).toBe(true);
  expect(control('30 zł').disabled).toBe(true);
  expect(hasText(w.saved)).toBe(false);
  await act(async () => resolve({ ...settings, version: 4, friendPercent: 15 }));
  expect(control('15%')).toMatchObject({ disabled: false, 'aria-checked': true });
  expect(control('30 zł').disabled).toBe(false);
  expect([...mounted].some((p) => p.role === 'status' && p.children === w.saved)).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
});
