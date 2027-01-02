import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, ClientAppointment } from '../src/api';
import { pl } from '../src/locales/pl';
import { visitCopy } from '../src/locales/visitCopy';
import { VisitsScreen } from '../src/screens/VisitsScreen';

type Control = {
  role?: string;
  'aria-label'?: string;
  'aria-pressed'?: boolean;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  label?: string;
  children?: ReactNode;
  style?: unknown;
  onPress?: () => void;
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
function MockControl(props: Control) {
  useMounted(props);
  return props.children;
}
function MockText(props: Control) {
  useMounted(props);
  return null;
}
jest.mock('../src/screens/VisitScreen', () => ({}));
jest.mock('../src/storage', () => ({ tokenStore: { get: jest.fn() } }));
jest.mock('../src/screens/profile/ProfileIcon', () => ({}));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  ScrollView: MockControl,
  View: MockControl,
  Text: MockText,
  RefreshControl: () => null,
}));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
jest.mock('../src/ui', () => ({
  colors: {},
  Heading: () => null,
  LoadingCards: () => null,
  ErrorText: () => null,
  Button: MockText,
  Pressable: MockControl,
  Card: MockControl,
}));

let root: Root;
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function visit(id: string, slug: string, name: string) {
  return {
    id,
    date: '2025-01-02',
    time: '10:00',
    status: 'cancelled',
    salon: { slug, name },
    service: { name: id },
    staff: { displayName: 'Ola' },
  } as ClientAppointment;
}
const past = visitCopy.pl.pastTab;
const first = visit('Cut', 'north', 'North');
const second = visit('Wash', 'south', 'South');

async function show(items: ClientAppointment[], overrides: Partial<ClientApi> = {}) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: { innerWidth: 320 } });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  const api = {
    signedIn: true,
    waitlist: async () => ({ items: [] }),
    appointments: async (scope: string) => ({ items: scope === 'past' ? items : [] }),
    visitSummary: async () => ({ completed: 0 }),
    ...overrides,
  } as ClientApi;
  await act(async () =>
    root.render(
      createElement(VisitsScreen, {
        api,
        t: pl,
        locale: 'pl',
        section: 'visits',
        favoritesVersion: 0,
        person: { id: 's', email: 's@example.test', locale: 'pl', receiveVisitSummary: true },
        onBook: jest.fn(),
        onOpenSalon: jest.fn(),
        onLocale: jest.fn(),
        onAppearance: () => {},
        onDeleteAccount: () => {},
        onSessionEnded: jest.fn(),
        onSignOut: async () => {},
        onVoucherOrder: jest.fn(),
        onBuyVoucher: jest.fn(),
      }),
    ),
  );
}
function control(label: string) {
  const match = [...mounted].find((p) => (p.accessibilityLabel ?? p.label) === label && p.onPress);
  if (!match) throw new Error('Missing button ' + label);
  return match;
}
async function press(label: string) {
  await act(async () => {
    control(label).onPress!();
  });
}
const chips = () => [...mounted].filter((p) => p['aria-pressed'] !== undefined);
const cards = () =>
  [...mounted]
    .map((p) => p.accessibilityLabel)
    .filter((s) => s?.startsWith('10:00 '))
    .sort();
const statuses = () => [...mounted].filter((p) => p.role === 'status').map((p) => p.children);

it('replaces empty history with one salon after refresh without offering a filter', async () => {
  const appointments = jest.fn<ClientApi['appointments']>().mockResolvedValue({ items: [] });
  await show([], { appointments });
  expect(statuses()).toEqual([pl.visits.emptyUpcoming]);
  await press(past);
  expect(statuses()).toEqual([pl.visits.emptyPast]);
  expect(chips()).toHaveLength(0);
  appointments.mockResolvedValue({ items: [first, visit('Trim', 'north', 'North')] });
  await press(pl.visits.refresh);
  expect(appointments).toHaveBeenLastCalledWith('past');
  expect(statuses()).toEqual([]);
  expect(cards()).toEqual(['10:00 Cut, North', '10:00 Trim, North']);
  expect(chips()).toHaveLength(0);
});

it('wraps long filter names at 320 px with large text and restores both salons', async () => {
  const long = 'Salon'.repeat(16);
  await show([visit('Cut', 'north', long), second]);
  await press(past);
  const group = [...mounted].find((p) => p['aria-label'] === pl.visits.salonFilter);
  expect(group?.style).toMatchObject({ flexWrap: 'wrap' });
  const chip = control(long);
  expect(chip.style).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ maxWidth: '100%' }),
      expect.objectContaining({ minHeight: 44 }),
    ]),
  );
  const text = (chip.children as ReactElement<Control>).props;
  expect(text.children).toBe(long);
  expect(text.style).toContainEqual(expect.objectContaining({ overflowWrap: 'anywhere' }));
  await press(long);
  expect(cards()).toEqual(['10:00 Cut, ' + long]);
  expect(control(long).accessibilityState?.selected).toBe(true);
  await press('South');
  expect(cards()).toEqual(['10:00 Wash, South']);
  expect(control(long)['aria-pressed']).toBe(false);
  await press(pl.visits.allSalons);
  expect(cards()).toEqual(['10:00 Cut, ' + long, '10:00 Wash, South']);
});

it('keeps both visits for the same slug when the first salon name is empty', async () => {
  await show([visit('Trim', 'north', ''), second, first]);
  await press(past);
  expect(chips()).toHaveLength(3);
  const north = chips().find(
    (p) => ![pl.visits.allSalons, 'South'].includes(p.accessibilityLabel!),
  )!;
  await act(async () => {
    north.onPress!();
    north.onPress!();
  });
  expect(cards().map((s) => s?.split(',')[0])).toEqual(['10:00 Cut', '10:00 Trim']);
  await press('South');
  expect(cards()).toEqual(['10:00 Wash, South']);
});

it('discards a late history summary after leaving and retries a failed return', async () => {
  type Summary = Awaited<ReturnType<ClientApi['visitSummary']>>;
  const delayed = Promise.withResolvers<Summary>();
  const empty = { completed: 0 } as Summary;
  const visitSummary = jest
    .fn<ClientApi['visitSummary']>()
    .mockReturnValueOnce(delayed.promise)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(empty);
  await show([first, second], { visitSummary });
  await press(past);
  await press(pl.visits.upcoming);
  await act(async () => delayed.resolve(empty));
  expect(statuses()).toEqual([pl.visits.emptyUpcoming]);
  expect(chips()).toHaveLength(0);
  await press(past);
  expect(cards()).toEqual([]);
  expect(statuses()).toEqual([]);
  await press(pl.visits.refresh);
  expect(visitSummary).toHaveBeenCalledTimes(3);
  expect(cards()).toEqual(['10:00 Cut, North', '10:00 Wash, South']);
});
