import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, BusinessApi, Upload, type VisitInvibWork } from '../src/api';
import { pl } from '../src/locales/pl';
import { ReviewSwitch, WorkState } from '../src/screens/InvibState';
import { VisitInvib } from '../src/screens/InvibWork';
import { invibWords } from '../src/screens/invibWords';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  disabled?: boolean;
  value?: unknown;
  onPress?: () => unknown;
  onValueChange?: (on: boolean) => void;
  onChangeText?: (text: string) => void;
};
const mounted = new Set<Control>();
function useMounted(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockView(props: Control) {
  useMounted(props);
  return props.children;
}
function MockText(props: Control) {
  useMounted(props);
  return null;
}
const mockCamera = jest.fn<() => Promise<object>>();
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: async () => ({ granted: mockAllowed.camera }),
  launchCameraAsync: () => mockCamera(),
  launchImageLibraryAsync: () => mockCamera(),
}));
const mockAllowed = { camera: true };
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: MockView,
  SafeAreaView: MockView,
}));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: MockView,
  ScrollView: MockView,
  Modal: MockView,
  Switch: MockText,
  Image: () => null,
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

const w = invibWords.pl;
const texts = () => [...mounted].map((p) => p.children).filter((c) => typeof c === 'string');
async function press(label: string) {
  const found = control(label);
  expect(found.disabled).not.toBe(true);
  await act(async () => void (await found.onPress!()));
}
const salonOf = (role: string) =>
  ({ orgId: 'org', locationId: 'loc', role, currency: 'PLN' }) as unknown as SalonChoice;
const draft: NonNullable<VisitInvibWork['work']> = {
  id: 'work-1',
  state: 'draft',
  style: null,
  traits: [],
  url: '/photo',
  beforeUrl: null,
  askedAt: null,
  answeredAt: null,
};
const nothing: VisitInvibWork = { work: null, canAdd: true, why: null };
const saved: VisitInvibWork = { work: draft, canAdd: true, why: null };
const api = () => new BusinessApi('', { get: async () => null, set: async () => undefined });

async function card(client: BusinessApi, answer: VisitInvibWork) {
  jest.spyOn(client, 'visitInvib').mockResolvedValue(answer);
  await act(async () =>
    root.render(
      createElement(VisitInvib, {
        api: client,
        salon: salonOf('staff'),
        t: pl,
        locale: 'pl',
        visitId: 'visit',
        service: 'Strzyżenie męskie',
        client: 'Anna',
      }),
    ),
  );
}

it('a photo of a finished visit becomes a request to its client', async () => {
  const client = api();
  await card(client, nothing);
  mockCamera.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'data:image/jpeg;base64,AAAA', mimeType: 'image/jpeg' }],
  });
  const photo = jest.spyOn(client, 'saveInvibPhoto').mockResolvedValue(saved);
  jest.spyOn(client, 'invibStyles').mockResolvedValue({
    styles: [
      { key: 'taper_fade', name: 'Taper fade' },
      { key: 'bob', name: 'Bob' },
    ],
    traits: ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, name: `Cecha ${key}` })),
  });
  const ask = jest.spyOn(client, 'askInvib').mockResolvedValue({
    work: { ...draft, state: 'asked' },
    canAdd: false,
    why: 'exists',
  });
  await press(w.take);
  expect(photo).toHaveBeenCalledWith('org', 'loc', 'visit', expect.any(Upload));
  expect(texts()).toContain('Strzyżenie męskie');
  // Without a haircut of the list nothing is sent.
  expect(control(w.send).disabled).toBe(true);
  await press('Taper fade');
  for (const key of ['a', 'b', 'c', 'd']) await press(`Cecha ${key}`);
  expect(control('Cecha e').disabled).toBe(true);
  await press(w.send);
  expect(ask).toHaveBeenCalledWith('org', 'loc', 'visit', {
    style: 'taper_fade',
    traits: ['a', 'b', 'c', 'd'],
  });
  expect(texts()).toContain(w.asked);
  expect(texts()).not.toContain(w.offer);
});

it('says why there is no camera, and sends nothing', async () => {
  const client = api();
  await card(client, nothing);
  const photo = jest.spyOn(client, 'saveInvibPhoto');
  mockAllowed.camera = false;
  await press(w.take);
  mockAllowed.camera = true;
  expect(texts()).toContain(pl.salon.photoNoAccess);
  expect(photo).not.toHaveBeenCalled();
});

it('offers nothing for a client without an account, an old visit or a colleague', async () => {
  const client = api();
  await card(client, { work: null, canAdd: false, why: 'no_account' });
  expect(texts()).toContain(w.noAccount);
  expect([...mounted].some((p) => p.accessibilityLabel === w.take)).toBe(false);
  act(() => root.render(null));
  await card(client, { work: null, canAdd: false, why: 'visit_not_done' });
  expect(texts()).toEqual([]);
  act(() => root.render(null));
  const other = api();
  jest.spyOn(other, 'visitInvib').mockRejectedValue(new ApiError(404, 'Not found'));
  await act(async () =>
    root.render(
      createElement(VisitInvib, {
        api: other,
        salon: salonOf('staff'),
        t: pl,
        locale: 'pl',
        visitId: 'visit',
        service: '',
        client: 'Anna',
      }),
    ),
  );
  expect(texts()).toEqual([]);
});

it('only the owner and managers let a work in', async () => {
  const client = api();
  const approve = jest.spyOn(client, 'approveInvib').mockResolvedValue(undefined);
  const onApproved = jest.fn();
  const show = (role: string) =>
    act(async () =>
      root.render(
        createElement(WorkState, {
          api: client,
          salon: salonOf(role),
          t: pl,
          locale: 'pl',
          work: { id: 'work-1', state: 'review', caption: 'Bob' },
          onApproved,
        }),
      ),
    );
  await show('staff');
  expect(texts()).toEqual([w.review]);
  await show('manager');
  await press(`${w.show} · Bob`);
  expect(approve).toHaveBeenCalledWith('org', 'loc', 'work-1');
  expect(onApproved).toHaveBeenCalled();
});

it('the owner switches the check on', async () => {
  const client = api();
  jest.spyOn(client, 'invibSettings').mockResolvedValue({ review: false });
  const save = jest.spyOn(client, 'setInvibSettings').mockResolvedValue({ review: true });
  await act(async () =>
    root.render(
      createElement(ReviewSwitch, { api: client, salon: salonOf('owner'), t: pl, locale: 'pl' }),
    ),
  );
  expect(control(w.check).value).toBe(false);
  await act(async () => control(w.check).onValueChange!(true));
  expect(save).toHaveBeenCalledWith('org', 'loc', true);
  expect(control(w.check).value).toBe(true);
});

it('has every text in every language', () => {
  for (const words of Object.values(invibWords)) {
    for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
    expect(words.note).toContain('{name}');
    expect(words.traits).toContain('{n}');
  }
});
