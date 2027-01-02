import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { gridUndo } from '../src/calendarGridWords';
import { calendarEdgeScroll } from '../src/calendarEdgeScroll';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { restoreMove, useMoveUndo } from '../src/MoveUndo';

vi.mock('react-native', async () => vi.importActual('react-native-web'));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let undo: ReturnType<typeof useMoveUndo>;
function Test({ scope }: { scope: string }) {
  undo = useMoveUndo(scope);
  return null;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  act(() => root.render(createElement(Test, { scope: 'one' })));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const before = {
  id: 'visit',
  locationId: 'one',
  start: '2097-10-27T01:30:00Z',
  durationMinutes: 45,
  staff: { id: 'a' },
  version: 4,
  status: 'confirmed',
} as Calendar['appointments'][number];
const after = {
  ...before,
  staff: { id: 'b', displayName: 'Eva' },
  durationMinutes: 60,
  version: 5,
  start: '2097-10-27T16:30:00Z',
};

it('uses the exact original instant, duration and specialist with the acknowledged version only once', async () => {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const save = vi.spyOn(api, 'reschedule').mockResolvedValue({ ...before, version: 6 } as never);
  act(() => undo.offer(before, after));
  act(() => {
    vi.advanceTimersByTime(9999);
  });
  await act(async () => {
    await restoreMove(api, { orgId: 'org', locationId: 'one' }, undo.take()!);
    expect(undo.take()).toBeUndefined();
  });
  expect(save).toHaveBeenCalledWith('org', 'one', 'visit', 5, before.start, 45, 'a');
  expect(undo.move).toBeNull();
});

it('expires at ten seconds, including a delayed tap after backgrounding', () => {
  act(() => undo.offer(before, after));
  act(() => {
    vi.advanceTimersByTime(10000);
  });
  expect(undo.move).toBeNull();
  act(() => undo.offer(before, after));
  vi.setSystemTime(Date.now() + 11000);
  act(() => {
    expect(undo.take()).toBeUndefined();
  });
});

it('rejects a later version, a superseded button and a different calendar', () => {
  act(() => undo.offer(before, { ...after, version: 6 }));
  expect(undo.move).toBeNull();
  act(() => undo.offer(before, after));
  const old = undo.take;
  act(() => undo.offer(after, { ...after, version: 6 }));
  expect(old()).toBeUndefined();
  expect(undo.move?.after.version).toBe(6);
  act(() => root.render(createElement(Test, { scope: 'two' })));
  expect(undo.move).toBeNull();
});

it('has an undo label in every salon language', () => {
  expect(gridUndo(DICTIONARIES.pl)).toBe('Cofnij');
  for (const locale of LOCALES) expect(gridUndo(DICTIONARIES[locale])).toBeTruthy();
});

const viewport = () => ({
  x: 200,
  y: 300,
  width: 320,
  height: 500,
  headerHeight: 46,
  maxX: 1100,
  maxY: 950,
  scrollX: vi.fn(),
  scrollY: vi.fn(),
});
it('keeps scrolling at a stationary bottom-right edge, clamps both axes and drops at the preview', () => {
  const edges = calendarEdgeScroll();
  const view = viewport();
  const draw = vi.fn();
  edges.track(view, 515, 795, false, draw);
  vi.advanceTimersByTime(5000);
  expect(view.scrollX).toHaveBeenLastCalledWith(1100);
  expect(view.scrollY).toHaveBeenLastCalledWith(950);
  expect(draw).toHaveBeenLastCalledWith(900, 650);
  edges.track(view, 515, 795, true, draw);
  expect(draw).toHaveBeenLastCalledWith(900, 650);
  expect(vi.getTimerCount()).toBe(0);
});

it('scrolls up below the sticky header and left, stops in the middle and forgets cancelled offsets', () => {
  const edges = calendarEdgeScroll();
  const view = viewport();
  const draw = vi.fn();
  edges.track(view, 202, 350, false, draw);
  vi.advanceTimersByTime(320);
  const [dx, dy] = draw.mock.lastCall!;
  expect(dx).toBeLessThan(0);
  expect(dy).toBeLessThan(0);
  edges.track(view, 350, 500, false, draw);
  vi.advanceTimersByTime(320);
  expect(draw).toHaveBeenLastCalledWith(dx, dy);
  edges.track(view, 515, 500, false, draw);
  edges.stop();
  vi.advanceTimersByTime(320);
  expect(draw).toHaveBeenLastCalledWith(dx, dy);
  edges.track(view, 350, 500, true, draw);
  expect(draw).toHaveBeenLastCalledWith(0, 0);
});
