import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, BusinessApi, type LastVisit as Answer } from '../src/api';
import { pl } from '../src/locales/pl';
import { LastVisit } from '../src/screens/LastVisit';
import { lastVisitWords } from '../src/screens/lastVisitWords';
import { usedProductsWords } from '../src/screens/usedProductsWords';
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

const text = (children: ReactNode): string =>
  Array.isArray(children) ? children.map(text).join('') : String(children ?? '');
const shown = () =>
  [...mounted]
    .map((p) => p.children)
    .filter((c) => typeof c === 'string' || (Array.isArray(c) && typeof c[0] === 'string'))
    .map(text);
const last: NonNullable<Answer['lastVisit']> = {
  start: '2026-12-08T10:00:00Z',
  date: '2026-12-08',
  service: { id: 'cut', name: 'Strzyżenie krótkie' },
  staff: { id: 'ola', displayName: 'Ola' },
  note: 'Boki dziewięć, nie skracać grzywki.',
  usedProducts: [
    { id: 'p1', name: 'Pasta matowa' },
    { id: 'p2', name: 'Szampon' },
  ],
  rhythmDays: 28,
  wishes: { mood: 'quiet', drink: 'coffee', note: null },
};

async function block(read: () => Promise<Answer>, wishes?: typeof last.wishes) {
  const api = new BusinessApi('', { get: async () => null, set: async () => undefined });
  const asked = jest.spyOn(api, 'lastVisit').mockImplementation(read);
  await act(async () =>
    root.render(
      createElement(LastVisit, {
        api,
        salon: { orgId: 'org', locationId: 'loc', role: 'staff' } as unknown as SalonChoice,
        t: pl,
        locale: 'pl',
        timeZone: 'Europe/Warsaw',
        visitId: 'visit',
        wishes,
      }),
    ),
  );
  return asked;
}

it('tells when, what and by whom, the note, the products, the gap and the lasting wishes', async () => {
  const asked = await block(async () => ({ lastVisit: last }));
  expect(asked).toHaveBeenCalledWith('org', 'loc', 'visit');
  const lines = shown();
  expect(lines).toContain(lastVisitWords.pl);
  expect(
    lines.some((l) => l.includes('08.12.2026') && l.includes('Strzyżenie krótkie · Ola')),
  ).toBe(true);
  expect(lines).toContain(last.note);
  expect(lines).toContain(`${usedProductsWords.pl.title}: Pasta matowa, Szampon`);
  expect(lines.some((l) => l.includes('28'))).toBe(true);
  expect(lines.some((l) => l.includes(pl.visit.mood.quiet))).toBe(true);
});

it('does not repeat the wishes already shown for today', async () => {
  await block(async () => ({ lastVisit: last }), last.wishes);
  expect(shown().some((l) => l.includes(pl.visit.mood.quiet))).toBe(false);
});

it.each([
  ['no earlier visit', async () => ({ lastVisit: null })],
  ['no right to the history', () => Promise.reject(new ApiError(403, 'Forbidden'))],
  ['the visit is gone', () => Promise.reject(new ApiError(404, 'Not found'))],
])('takes no place: %s', async (_, read) => {
  await block(read);
  expect(mounted.size).toBe(0);
});

it('says that the block could not be read and reads it again', async () => {
  let broken = true;
  const asked = await block(() =>
    broken
      ? Promise.reject(new ApiError(500, 'Broken'))
      : Promise.resolve({ lastVisit: { ...last, note: null, rhythmDays: null, usedProducts: [] } }),
  );
  broken = false;
  const retry = [...mounted].find((p) => p.accessibilityLabel?.startsWith(pl.retry))!;
  await act(async () => void (await retry.onPress!()));
  expect(asked).toHaveBeenCalledTimes(2);
  expect(shown()).toContain(lastVisitWords.pl);
  expect(shown().some((l) => l.includes(usedProductsWords.pl.title))).toBe(false);
});
