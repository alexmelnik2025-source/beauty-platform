import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, BusinessApi, type ClientPhotoList } from '../src/api';
import { presetForClient } from '../src/newVisit';
import { pl } from '../src/locales/pl';
import { beforeAfter, choose, ClientPhotos } from '../src/screens/ClientPhotos';
import { clientPhotosWords } from '../src/screens/clientPhotosWords';
import { finishWords } from '../src/screens/finishWords';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  accessibilityRole?: string;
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
jest.mock('../src/FormScrollView', () => ({
  FormScrollView: MockView,
  FocusedField: jest.requireActual<typeof import('react')>('react').createContext(null),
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
  Image: MockText,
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

const w = clientPhotosWords.pl;
const f = finishWords.pl;
const all = (label: string) => [...mounted].filter((p) => p.accessibilityLabel === label);
function control(label: string) {
  expect(all(label)).toHaveLength(1);
  return all(label)[0]!;
}
async function press(label: string) {
  const found = control(label);
  expect(found.disabled).not.toBe(true);
  await act(async () => void (await found.onPress!()));
}
const shown = () => [...mounted].map((p) => p.children).filter((c) => typeof c === 'string');

type Visit = ClientPhotoList['visits'][number];
const photo = (id: string, label: 'before' | 'after') => ({
  id,
  label,
  url: `/v1/public/result-photos/${id}`,
  contentType: 'image/webp',
  sizeBytes: 1,
  createdAt: '2020-12-08T10:00:00Z',
});
const visits: Visit[] = [
  {
    appointmentId: 'december',
    start: '2020-12-08T10:00:00Z',
    service: { id: 'combo', name: 'Combo' },
    staff: { id: 'ola', displayName: 'Ola' },
    mayChange: true,
    photos: [photo('b', 'before'), photo('a', 'after')],
  },
  {
    appointmentId: 'november',
    start: '2020-11-05T10:00:00Z',
    service: { id: 'cut', name: 'Strzyżenie' },
    staff: { id: 'jan', displayName: 'Jan' },
    mayChange: false,
    photos: [photo('n', 'after')],
  },
];
const salon = { orgId: 'org', locationId: 'loc', role: 'owner' } as SalonChoice;
const api = new BusinessApi('', { get: async () => null, set: async () => undefined });
async function open(
  answer: () => Promise<ClientPhotoList>,
  onRepeat?: Parameters<typeof ClientPhotos>[0]['onRepeat'],
) {
  const load = jest.spyOn(api, 'clientPhotos').mockImplementation(answer);
  await act(async () =>
    root.render(
      createElement(ClientPhotos, {
        api,
        salon,
        t: pl,
        locale: 'pl',
        timeZone: 'Europe/Warsaw',
        client: { id: 'anna', name: 'Anna' },
        onRepeat,
        onBack: jest.fn(),
      }),
    ),
  );
  return load;
}
const ready = async () => ({ visits });
const pictures = () => images(/^(Przed|Po) · .* · (Ola|Jan)$/);
const images = (label: RegExp) =>
  [...mounted].filter((p) => label.test(p.accessibilityLabel ?? '') && !p.onPress);

it('shows the photos by visits and repeats one with its service and specialist', async () => {
  const onRepeat = jest.fn();
  const load = await open(ready, onRepeat);
  expect(load).toHaveBeenCalledWith('org', 'loc', 'anna');
  expect(pictures()).toHaveLength(3);
  expect(shown()).toContain(f.private);
  await press(`${w.repeat} · 5 listopada 2020`);
  expect(onRepeat).toHaveBeenCalledWith(visits[1]);
  expect(
    presetForClient(visits[1]!, { id: 'anna', name: 'Anna', phone: null }, '2027-01-02'),
  ).toMatchObject({
    serviceId: 'cut',
    staffId: 'jan',
    date: '2027-01-02',
    customer: { id: 'anna' },
  });
});

it('offers no new booking to a person without the right to add visits', async () => {
  await open(ready);
  expect([...mounted].some((p) => p.accessibilityLabel?.startsWith(w.repeat))).toBe(false);
});

it('pairs before and after only within one visit', async () => {
  expect(beforeAfter(visits[0]!).map((pair) => pair.map((p) => p?.id))).toEqual([['b', 'a']]);
  expect(beforeAfter(visits[1]!)).toEqual([]);
  expect(
    beforeAfter({
      photos: [photo('a1', 'after'), photo('b1', 'before'), photo('a2', 'after')],
    }).map((pair) => pair.map((p) => p?.id)),
  ).toEqual([
    ['b1', 'a1'],
    [undefined, 'a2'],
  ]);
  await open(ready);
  await press(w.beforeAfter);
  expect(pictures()).toHaveLength(2);
});

it('compares two photos of any visits; a third replaces the first', async () => {
  expect(choose(choose(choose([], 'a'), 'b'), 'c')).toEqual(['b', 'c']);
  expect(choose(['a', 'b'], 'a')).toEqual(['b']);
  await open(ready);
  await press(w.compare);
  expect(shown()).toContain(w.two);
  await press('1. Przed · 8 grudnia 2020');
  await press('3. Po · 5 listopada 2020');
  expect(shown()).not.toContain(w.two);
  expect(pictures()).toHaveLength(5);
});

it('erases the photos of a visit after a confirmation, only where the person may', async () => {
  await open(ready);
  const revoke = jest
    .spyOn(api, 'revokeResultPhotos')
    .mockRejectedValueOnce(new ApiError(503, 'DOWN', 'down'))
    .mockResolvedValue(undefined as never);
  expect(all(`${w.withdrawn} · 5 listopada 2020`)).toHaveLength(0);
  await press(`${w.withdrawn} · 8 grudnia 2020`);
  expect(revoke).not.toHaveBeenCalled();
  expect(shown()).toContain(w.ask);
  await press(pl.visit.no);
  expect(shown()).not.toContain(w.ask);
  await press(`${w.withdrawn} · 8 grudnia 2020`);
  await press(pl.visit.yes);
  expect(pictures()).toHaveLength(3);
  await press(pl.visit.yes);
  expect(revoke).toHaveBeenLastCalledWith('org', 'loc', 'december');
  expect(pictures()).toHaveLength(1);
});

it('says when there are no photos, and reads again after a failure', async () => {
  let down = true;
  jest.restoreAllMocks();
  const load = await open(async () => {
    if (down) throw new ApiError(503, 'DOWN', 'down');
    return { visits: [] };
  });
  expect(shown()).not.toContain(w.none);
  down = false;
  await press(pl.retry);
  expect(load).toHaveBeenCalledTimes(2);
  expect(shown()).toContain(w.none);
});

it('has the words of every language of the app', () => {
  for (const words of Object.values(clientPhotosWords))
    for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
});
