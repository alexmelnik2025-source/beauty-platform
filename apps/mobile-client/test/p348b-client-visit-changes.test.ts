import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type BookedVisit } from '../src/api';
import { formatDay, visitActions } from '../src/format';
import { DICTIONARIES } from '../src/i18n';
import { MoveVisit, useVisitChanges } from '../src/screens/visitChanges';

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: 'div',
  Text: 'span',
  ScrollView: 'section',
}));
vi.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: ({ label }: { label: string }) => label,
  Chip: ({ label }: { label: string }) => label,
  Pressable: (props: { accessibilityLabel: string; accessibilityState: { selected: boolean } }) =>
    createElement('button', {
      'aria-label': props.accessibilityLabel,
      'aria-pressed': props.accessibilityState.selected,
    }),
}));

const t = DICTIONARIES.en;
const first = {
  date: '2099-01-15',
  time: '11:00',
  start: '2099-01-15T10:00:00Z',
  staffIds: ['ola'],
  discountPercent: null,
};
const second = { ...first, date: '2099-01-16', time: '14:30', start: '2099-01-16T13:30:00Z' };
const visit = {
  id: 'visit',
  date: first.date,
  time: '09:00',
  start: '2099-01-15T08:00:00Z',
  end: '2099-01-15T08:30:00Z',
  timezone: 'Europe/Warsaw',
  status: 'confirmed',
  canChange: true,
  staff: { id: 'ola', displayName: 'Ola' },
  service: { id: 'cut' },
  salon: { slug: 'salon' },
} as BookedVisit;
const availability = {
  timezone: visit.timezone,
  serviceId: 'cut',
  durationMinutes: 30,
  slots: [first, second],
};
let root: ReturnType<typeof createRoot> | undefined;
async function close() {
  await act(async () => root?.unmount());
  root = undefined;
}
afterEach(async () => {
  await close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
  const client = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const freeTimes = vi.spyOn(client, 'freeTimes').mockResolvedValue(availability);
  const api = { appointment: vi.fn(), cancel: vi.fn(), reschedule: vi.fn() };
  const onVisit = vi.fn();
  const onUncertain = vi.fn();
  const refresh = vi.fn();
  const sessionEnded = vi.fn(() => false);
  let changes!: ReturnType<typeof useVisitChanges>;
  function Panel() {
    changes = useVisitChanges({
      client,
      api,
      visit,
      t,
      onVisit,
      onUncertain,
      refresh,
      sessionEnded,
    });
    return null;
  }
  await act(async () => root?.render(createElement(Panel)));
  return {
    api,
    onVisit,
    onUncertain,
    refresh,
    sessionEnded,
    freeTimes,
    get state() {
      return changes;
    },
    markup: () =>
      renderToStaticMarkup(createElement(MoveVisit, { changes, visit, t, locale: 'en' })),
  };
}

it('drops the old confirmation and exposes only the selected day’s times in large text mode', async () => {
  const panel = await open();
  await act(async () => panel.state.startMoving());
  await act(async () => panel.state.selectSlot(first));
  expect(panel.markup()).toContain('role="alertdialog"');
  await act(async () => panel.state.selectDay(second.date));
  const html = panel.markup();
  expect(html).toContain(`aria-label="${formatDay(second.date, 'en')}" aria-pressed="true"`);
  expect(html).toContain(`aria-label="${formatDay(first.date, 'en')}" aria-pressed="false"`);
  expect(html).not.toContain('<section');
  expect(html).not.toContain('role="alertdialog"');
  expect(html).not.toContain(first.time);
  expect(html).toContain(second.time);
  expect(panel.api.reschedule).not.toHaveBeenCalled();
  await act(async () => panel.state.selectSlot(second));
  expect(panel.markup()).toContain(formatDay(second.date, 'en'));
  expect(panel.markup()).toContain(t.visit.moveYes);
});

it('checks a cancellation missing the salon before accepting an already cancelled visit', async () => {
  const panel = await open();
  const cancelled = { ...visit, status: 'cancelled', canChange: false };
  panel.api.cancel.mockResolvedValueOnce({ ...cancelled, salon: null });
  panel.api.appointment.mockResolvedValueOnce(cancelled);
  await act(async () => panel.state.askCancel());
  await act(async () => {
    await Promise.all([panel.state.cancel(), panel.state.cancel()]);
  });
  expect(panel.api.cancel).toHaveBeenCalledTimes(1);
  expect(panel.api.appointment).toHaveBeenCalledWith(visit.id);
  expect(panel.onVisit.mock.calls).toEqual([[cancelled]]);
  expect(panel.state.done).toBe(t.visit.cancelled);
  expect(panel.state.asking).toBe(false);
  expect(visitActions(panel.onVisit.mock.calls[0]![0])).toEqual({
    cancel: false,
    move: false,
    tooLate: false,
  });
});

it('does not report a cancellation when a lost reply is followed by a completed past visit', async () => {
  const panel = await open();
  const past = {
    ...visit,
    status: 'completed',
    canChange: false,
    date: '2020-01-15',
    start: '2020-01-15T08:00:00Z',
    end: '2020-01-15T08:30:00Z',
  };
  panel.api.cancel.mockRejectedValueOnce(new TypeError('offline'));
  panel.api.appointment.mockResolvedValueOnce(past);
  await act(async () => panel.state.askCancel());
  await act(panel.state.cancel);
  expect(panel.api.appointment).toHaveBeenCalledWith(visit.id);
  expect(panel.onVisit).not.toHaveBeenCalled();
  expect(panel.onUncertain).toHaveBeenCalledTimes(1);
  expect(panel.state.done).toBe('');
  expect(panel.state.changeFailure).toBe('network');
  expect(panel.state.busy).toBe(false);
});

it('ignores a late deadline error after the session ends and the panel unmounts', async () => {
  const panel = await open();
  let reject!: (error: Error) => void;
  panel.api.reschedule.mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  await act(async () => panel.state.startMoving());
  let request!: Promise<void>;
  await act(async () => {
    request = panel.state.move(first);
  });
  expect(panel.state.busy).toBe(true);
  panel.sessionEnded.mockReturnValue(true);
  await close();
  reject(new ApiError(409, 'late', 'TOO_LATE_TO_CHANGE'));
  await request;
  expect(panel.onVisit).not.toHaveBeenCalled();
  expect(panel.onUncertain).not.toHaveBeenCalled();
  expect(panel.refresh).not.toHaveBeenCalled();
  expect(panel.freeTimes).toHaveBeenCalledTimes(1);
});

it('keeps the retried day and time when the expired availability request finally returns', async () => {
  const panel = await open();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let resolve!: (result: typeof availability) => void;
  panel.freeTimes.mockReturnValueOnce(
    new Promise<typeof availability>((done) => {
      resolve = done;
    }),
  );
  await act(async () => panel.state.startMoving());
  expect(panel.state.slots).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_001);
  });
  expect(panel.state.slotFailure?.message).toBe(t.error.network);
  await act(async () => {
    panel.state.slotFailure?.retry?.();
  });
  expect(panel.freeTimes).toHaveBeenCalledTimes(2);
  await act(async () => panel.state.selectDay(second.date));
  await act(async () => panel.state.selectSlot(second));
  await act(async () => resolve({ ...availability, slots: [] }));
  expect(panel.state.slots).toEqual([first, second]);
  expect(panel.state.pending).toEqual(second);
  expect(panel.state.slotFailure).toBeNull();
  expect(panel.markup()).toContain('role="alertdialog"');
});
