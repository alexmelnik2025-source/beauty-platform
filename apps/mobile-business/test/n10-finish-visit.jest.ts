import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, BusinessApi, Upload, type AppointmentDetail, type LastVisit } from '../src/api';
import { pl } from '../src/locales/pl';
import { FinishVisit, withLastNote } from '../src/screens/FinishVisit';
import { finishWords } from '../src/screens/finishWords';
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
jest.mock('../src/FormScrollView', () => ({
  FormScrollView: MockView,
  FocusedField: jest.requireActual<typeof import('react')>('react').createContext(null),
}));
jest.mock('../src/screens/ProductPickerSheet', () => ({ ProductPickerSheet: () => null }));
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

const w = finishWords.pl;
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

const visit = {
  id: 'visit',
  version: 4,
  date: '2027-01-12',
  service: { id: 'cut', name: 'Strzyżenie' },
  staff: { id: 'ola', displayName: 'Ola' },
  customer: { id: 'anna', name: 'Anna' },
  priceGrosze: 12000,
  note: 'Dzisiejsza notatka',
} as unknown as AppointmentDetail;
const last: LastVisit = {
  lastVisit: {
    start: '2026-12-08T10:00:00Z',
    date: '2026-12-08',
    service: { id: 'cut', name: 'Strzyżenie' },
    staff: { id: 'ola', displayName: 'Ola' },
    note: 'Boki dziewięć',
    usedProducts: [
      { id: 'wax', name: 'Pasta matowa' },
      { id: 'gone', name: 'Wycofany' },
    ],
    rhythmDays: null,
    wishes: null,
  },
};
const photo = (id: string, label: 'before' | 'after') => ({
  id,
  label,
  url: '/' + id,
  contentType: 'image/webp',
  sizeBytes: 1,
  createdAt: '2027-01-12T12:00:00Z',
});

async function screen(used: string[] = []) {
  const api = new BusinessApi('', { get: async () => null, set: async () => undefined });
  const onVisit = jest.fn();
  const onClose = jest.fn();
  let marked = used;
  const calls = {
    last: jest.spyOn(api, 'lastVisit').mockResolvedValue(last),
    photos: jest.spyOn(api, 'resultPhotos').mockResolvedValue({ items: [] }),
    add: jest
      .spyOn(api, 'addResultPhoto')
      .mockImplementation(async (_o, _l, _i, label) => photo('new', label)),
    note: jest.spyOn(api, 'setVisitNote').mockImplementation(async (_o, _l, _i, version, note) => ({
      ...visit,
      version: version + 1,
      note,
    })),
    used: jest.spyOn(api, 'setUsedProduct').mockImplementation(async (_o, _l, _i, id, on) => {
      marked = on ? [...marked, id] : marked.filter((p) => p !== id);
      return { sales: [], totalGrosze: 0, usedProductIds: marked } as never;
    }),
  };
  jest.spyOn(api, 'products').mockResolvedValue({
    products: [
      { id: 'wax', name: 'Pasta matowa', active: true },
      { id: 'shampoo', name: 'Szampon', active: true },
      { id: 'other', name: 'Lakier', active: true },
    ],
    reserved: [],
  } as never);
  jest
    .spyOn(api, 'productSales')
    .mockResolvedValue({ sales: [], totalGrosze: 0, usedProductIds: used } as never);
  const render = (current: AppointmentDetail) =>
    act(async () =>
      root.render(
        createElement(FinishVisit, {
          api,
          salon: {
            orgId: 'org',
            locationId: 'loc',
            role: 'staff',
            currency: 'PLN',
          } as unknown as SalonChoice,
          t: pl,
          locale: 'pl',
          timeZone: 'Europe/Warsaw',
          visit: current,
          draftKey: 'visit.finish',
          onVisit,
          onClose,
        }),
      ),
    );
  return { api, calls, onVisit, onClose, render };
}

it('can be skipped: nothing is written', async () => {
  const { calls, onClose, render } = await screen(['shampoo']);
  await render(visit);
  act(() => control(pl.visit.note).onChangeText!('Nie zapisuj'));
  await press(w.skip);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(calls.note).not.toHaveBeenCalled();
  expect(calls.used).not.toHaveBeenCalled();
  expect(shown()).toContain(w.later);
});

it('a photo only after the consent, with its "before" or "after"', async () => {
  const { calls, render } = await screen();
  await render(visit);
  const take = invibWords.pl.take;
  expect(all(take)).toHaveLength(0);
  act(() => control(w.consent).onValueChange!(true));
  mockCamera.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'data:image/jpeg;base64,AAAA', mimeType: 'image/jpeg' }],
  });
  await press(w.before);
  await press(take);
  expect(calls.add).toHaveBeenCalledWith('org', 'loc', 'visit', 'before', expect.any(Upload));
  calls.add.mockRejectedValue(new ApiError(409, 'Gone', 'RESULT_PHOTOS_UNAVAILABLE'));
  await press(take);
  expect(shown()).toContain(w.closed);
});

it('six photos are all there may be', async () => {
  const { calls, render } = await screen();
  calls.photos.mockResolvedValue({
    items: Array.from({ length: 6 }, (_, i) => photo('p' + i, 'after')),
  });
  await render(visit);
  expect(all(w.consent)).toHaveLength(0);
});

it('"Jak ostatnio" adds the note and the products that are still there; "Zakończ" saves them', async () => {
  const { calls, onVisit, onClose, render } = await screen(['shampoo']);
  await render(visit);
  await press(w.asLast);
  expect(control(w.asLast).disabled).toBe(true);
  expect(control(pl.visit.note).value).toBe('Dzisiejsza notatka\nBoki dziewięć');
  await press('Szampon');
  await press(w.finish);
  expect(calls.used.mock.calls.map((c) => c.slice(3))).toEqual([
    ['shampoo', false],
    ['wax', true],
  ]);
  expect(calls.note).toHaveBeenCalledWith(
    'org',
    'loc',
    'visit',
    4,
    'Dzisiejsza notatka\nBoki dziewięć',
  );
  expect(onVisit).toHaveBeenCalledWith(expect.objectContaining({ version: 5 }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('keeps the note of a colleague who changed the visit meanwhile', async () => {
  const { api, calls, onVisit, onClose, render } = await screen();
  await render(visit);
  act(() => control(pl.visit.note).onChangeText!('Moja'));
  calls.note.mockRejectedValueOnce(new ApiError(409, 'Changed', 'VERSION_CONFLICT'));
  const fresh = { ...visit, version: 9, note: 'Notatka koleżanki' };
  jest.spyOn(api, 'appointment').mockResolvedValue(fresh);
  await press(w.finish);
  expect(onClose).not.toHaveBeenCalled();
  expect(onVisit).toHaveBeenCalledWith(fresh);
  await render(fresh);
  expect(control(pl.visit.note).value).toBe('Notatka koleżanki\nMoja');
  await press(w.finish);
  expect(calls.note).toHaveBeenLastCalledWith('org', 'loc', 'visit', 9, 'Notatka koleżanki\nMoja');
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('without the right to the notes of a colleague there is no note', async () => {
  const { calls, onClose, render } = await screen();
  calls.last.mockRejectedValue(new ApiError(403, 'Forbidden'));
  await render(visit);
  expect(all(pl.visit.note)).toHaveLength(0);
  await press(w.finish);
  expect(calls.note).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('the last note never replaces or repeats what is written', () => {
  expect(withLastNote('', 'Boki 9')).toBe('Boki 9');
  expect(withLastNote('Dziś krócej', 'Boki 9')).toBe('Dziś krócej\nBoki 9');
  expect(withLastNote('Boki 9, grzywka', 'Boki 9')).toBe('Boki 9, grzywka');
  expect(withLastNote('Dziś', null)).toBe('Dziś');
  expect(withLastNote('x'.repeat(499), 'Boki 9')).toHaveLength(500);
});
