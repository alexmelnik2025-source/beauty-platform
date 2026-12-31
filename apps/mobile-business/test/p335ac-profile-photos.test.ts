import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ProfileScreen } from '../src/screens/ProfileScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => unknown;
  message?: string;
  onChangeText?: (text: string) => void;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  role?: string;
  source?: { uri: string };
  style?: { width?: number };
};
const controls = new Set<Control>();
function ControlView(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
const pick = vi.hoisted(() => vi.fn());
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: pick }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  Pressable: ControlView,
  View: ControlView,
  Text: (props: Control) => {
    ControlView(props);
    return null;
  },
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Image: ControlView,
  ActivityIndicator: () => null,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Card: ControlView,
  Heading: () => null,
  ErrorText: ControlView,
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: ControlView }));
vi.mock('../src/screens/RateSteps', () => ({ RateProgress: () => null }));
vi.mock('../src/formFields', () => ({ FormField: ControlView }));
vi.mock('../src/screens/BookingLinkScreen', () => ({ ActionError: ControlView }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  pick.mockReset();
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.en;
function button(label: string) {
  const match = [...controls].find((c) => c.accessibilityLabel === label && c.onPress);
  expect(match, label).toBeDefined();
  return match!.onPress!;
}
async function press(label: string) {
  await act(async () => {
    await button(label)();
  });
}

const asset = { uri: 'file:///photo.jpg', mimeType: 'image/jpeg' };
const photo = new Blob(['photo'], { type: asset.mimeType });
const add = t.salonProfile.addWork;
const caption = 'Waves';
const work = { id: 'new', caption, serviceName: 'Cut', url: '/new' };
const full = Array.from({ length: 20 }, (_, i) => ({
  ...work,
  id: String(i),
  caption: 'Long caption '.repeat(15),
  url: '/' + i,
}));
const find = (label: string) => [...controls].find((c) => c.accessibilityLabel === label);
const me = { id: 'me', displayName: 'Eva', languages: ['en'] };

async function profile(
  portfolio = vi.fn().mockResolvedValue([]),
  staff = vi.fn().mockResolvedValue([me]),
) {
  const addWork = vi.fn().mockResolvedValue(undefined);
  const removeWork = vi.fn().mockResolvedValue(undefined);
  const api = {
    staff,
    portfolio,
    addWork,
    removeWork,
    services: async () => [{ id: 'cut', name: 'Cut', staffIds: ['me'] }],
    absoluteUrl: (url: string) => url,
  } as unknown as BusinessApi;
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'staff' as const,
    orgName: 'Studio',
    locationName: 'Studio',
    city: 'Warsaw',
    currency: 'PLN',
  };
  pick.mockResolvedValue({ canceled: false, assets: [asset] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(photo)),
  );
  await act(async () =>
    root.render(
      createElement(ProfileScreen, { api, salon, t, staffId: 'me', locale: 'en', onBack: vi.fn() }),
    ),
  );
  return { addWork, removeWork, portfolio };
}
async function prepare() {
  await press(t.salonProfile.portfolio);
  act(() => find(t.salonProfile.caption)!.onChangeText!(caption));
}
async function twice(label: string) {
  const tap = button(label);
  await act(async () => {
    await Promise.all([tap(), tap()]);
  });
}

it('opens the gallery only after a valid profile and retries incomplete photos', async () => {
  const portfolio = vi
    .fn()
    .mockResolvedValueOnce([{ id: '1' }])
    .mockResolvedValue([]);
  await profile(
    portfolio,
    vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'me' }])
      .mockResolvedValue([me]),
  );
  for (let i = 0; i < 2; i++) {
    expect(find(t.salonProfile.portfolio)).toBeUndefined();
    await press(t.retry);
  }
  await press(t.salonProfile.portfolio);
  expect(find(add)).toBeUndefined();
  await press(t.retry);
  expect(find(add)).toBeDefined();
});
it('recovers from denied access, picker cancellation and discarded preview without uploading', async () => {
  const { addWork } = await profile();
  await prepare();
  pick
    .mockRejectedValueOnce({ code: 'ERR_ACCESS_DENIED' })
    .mockResolvedValueOnce({ canceled: true, assets: null });
  await press(add);
  expect([...controls].some((c) => c.message === t.salon.photoNoAccess)).toBe(true);
  await press(add);
  expect([...controls].some((c) => c.message)).toBe(false);
  await press(add);
  await press(t.staffProfile.cancel);
  expect([...controls].some((c) => c.source?.uri === asset.uri)).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  expect(addWork).not.toHaveBeenCalled();
});
it('ignores a picker reply after leaving the profile', async () => {
  await profile();
  await prepare();
  let resolve!: (value: unknown) => void;
  pick.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  let pending: unknown;
  act(() => {
    pending = button(add)();
  });
  act(() => root.render(null));
  await act(async () => {
    resolve({ canceled: false, assets: [asset] });
    await pending;
  });
  expect(fetch).not.toHaveBeenCalled();
});
it('retries a failed upload once with the same selection after checking the gallery', async () => {
  const { addWork, portfolio } = await profile();
  addWork.mockRejectedValueOnce(new Error());
  await prepare();
  await twice(add);
  await twice(add);
  expect(addWork).toHaveBeenCalledTimes(1);
  portfolio.mockResolvedValueOnce([]).mockResolvedValue([work]);
  await twice(t.retry);
  expect(pick).toHaveBeenCalledTimes(1);
  expect(addWork).toHaveBeenCalledTimes(2);
  expect(addWork).toHaveBeenLastCalledWith('org', 'loc', 'me', caption, 'cut', expect.anything());
  button('Waves · Cut');
});
it.each(['conflict', 'lost reply'])(
  'respects a newly full gallery after %s and frees one slot on deletion',
  async (mode) => {
    const { addWork, removeWork } = await profile(
      vi.fn().mockResolvedValueOnce(full.slice(1)).mockResolvedValue(full),
    );
    addWork.mockRejectedValueOnce(
      mode === 'conflict' ? new ApiError(409, 'Full', 'PORTFOLIO_FULL') : new Error(),
    );
    await prepare();
    await press(add);
    await press(add);
    if (mode === 'lost reply') await press(t.retry);
    expect(addWork).toHaveBeenCalledTimes(1);
    expect(find(add)).toBeUndefined();
    expect([...controls].some((c) => c.children === t.salon.photoAdded)).toBe(false);
    const first = full[0]!;
    button(first.caption + ' · Cut · 1 / 20');
    const thumbnail = [...controls].find((c) => c.source?.uri === first.url);
    expect(thumbnail?.style?.width).toBeLessThanOrEqual(320 - 2 * 32);
    const text = [...controls].find(
      (c) => Array.isArray(c.children) && c.children.includes(first.caption),
    );
    expect(text).toBeDefined();
    expect(text?.allowFontScaling).not.toBe(false);
    expect(text?.numberOfLines).toBeUndefined();
    await press(t.staffProfile.photoRemove + ' · ' + first.caption + ' · 1 / 20');
    await twice(t.salon.photoRemoveYes);
    expect(removeWork).toHaveBeenCalledTimes(1);
    expect(find(add)).toBeDefined();
  },
);

it('recognizes the saved twentieth photo after a lost reply without sending it twice', async () => {
  const initial = full.slice(1);
  const { addWork } = await profile(
    vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue([...initial, work]),
  );
  addWork.mockRejectedValueOnce(new Error());
  await prepare();
  await press(add);
  await press(add);
  await press(t.retry);
  expect(addWork).toHaveBeenCalledTimes(1);
  expect(find(add)).toBeUndefined();
  expect([...controls].some((c) => c.role === 'status' && c.children === t.salon.photoAdded)).toBe(
    true,
  );
  button('Waves · Cut');
});

it('does not refresh the closed portfolio when a late upload reports the limit', async () => {
  const { addWork, portfolio } = await profile();
  let reject!: (error: Error) => void;
  addWork.mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  await prepare();
  await press(add);
  let pending: unknown;
  await act(async () => {
    pending = button(add)();
  });
  expect(addWork).toHaveBeenCalledTimes(1);
  await press(t.salonProfile.portfolio);
  await act(async () => {
    reject(new ApiError(409, 'Full', 'PORTFOLIO_FULL'));
    await pending;
  });
  expect(portfolio).toHaveBeenCalledTimes(1);
  expect(find(add)).toBeUndefined();
});
