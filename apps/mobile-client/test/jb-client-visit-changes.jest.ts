import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, ClientApi, type BookedVisit } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { visitActions } from '../src/format';
import {
  CancelVisit,
  MoveVisit,
  useVisitChanges,
  type VisitChangeApi,
} from '../src/screens/visitChanges';
import { ErrorText } from '../src/ui';

jest.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  StyleSheet: { create: (s: unknown) => s },
}));
type Control = { label: string; disabled?: boolean; busy?: boolean; onPress: () => void };
const mockButtons = new Map<string, Control>();
const mockTimes = new Map<string, Control>();
function useControl(controls: Map<string, Control>, props: Control) {
  useLayoutEffect(() => {
    controls.set(props.label, props);
    return () => {
      controls.delete(props.label);
    };
  }, [controls, props]);
  return null;
}
jest.mock('../src/ui', () => ({
  Button: (props: Control) => useControl(mockButtons, props),
  Chip: (props: Control) => useControl(mockTimes, props),
  Pressable: () => null,
  ErrorText: jest.fn(() => null),
  colors: {},
}));

const slot = (hour: number) => ({
  date: '2099-01-15',
  time: hour + ':00',
  start: '2099-01-15T' + (hour - 1) + ':00:00Z',
  staffIds: ['ola'],
  discountPercent: null,
});
const visit = {
  ...slot(11),
  id: 'visit',
  end: slot(12).start,
  timezone: 'Europe/Warsaw',
  staff: { id: 'ola', displayName: 'Ola' },
  status: 'confirmed',
  canChange: true,
} as unknown as BookedVisit;
const target = slot(13);
const availability = {
  timezone: visit.timezone,
  serviceId: 'cut',
  durationMinutes: 60,
  slots: [slot(11), target],
};
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  jest.clearAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

async function press(label: string, twice = false) {
  const control = mockButtons.get(label) ?? mockTimes.get(label);
  if (!control) throw new Error('Missing control: ' + label);
  expect(control.disabled || control.busy).toBeFalsy();
  await act(async () => {
    control.onPress();
    if (twice) control.onPress();
  });
}

describe.each(['pl', 'en', 'uk', 'ru'] as const)('%s visit changes', (locale) => {
  const t = DICTIONARIES[locale];
  const v = t.visit;
  async function open(action: 'move' | 'cancel') {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
    const client = new ClientApi('', { get: async () => null, set: async () => {} });
    const freeTimes = jest.spyOn(client, 'freeTimes').mockResolvedValue(availability);
    const api: jest.Mocked<VisitChangeApi<BookedVisit>> = {
      appointment: jest.fn(),
      cancel: jest.fn(),
      reschedule: jest.fn(),
    };
    const onVisit = jest.fn();
    let changes!: ReturnType<typeof useVisitChanges<BookedVisit>>;
    function Panel() {
      changes = useVisitChanges({ client, api, visit, t, onVisit, refresh: async () => {} });
      const props = { changes, visit, t, locale };
      if (changes.moving) return createElement(MoveVisit, props);
      if (changes.asking) return createElement(CancelVisit, props);
      return null;
    }
    await act(async () => root.render(createElement(Panel)));
    await act(async () => {
      if (action === 'move') changes.startMoving();
      else changes.askCancel();
    });
    if (action === 'move') {
      expect(freeTimes).toHaveBeenCalledWith(visit, expect.any(String));
      expect([...mockTimes.keys()]).toEqual([target.time]);
      await press(target.time);
      expect(api.reschedule).not.toHaveBeenCalled();
    }
    expect(api.cancel).not.toHaveBeenCalled();
    return {
      api,
      onVisit,
      freeTimes,
      get state() {
        return changes;
      },
    };
  }

  it('keeps the original visit on No', async () => {
    const panel = await open('cancel');
    expect(panel.state.asking).toBe(true);
    await press(v.cancelNo);
    expect(panel.state.asking).toBe(false);
    expect(panel.api.cancel).not.toHaveBeenCalled();
    expect(panel.onVisit).not.toHaveBeenCalled();
  });

  it('reloads availability after a conflict and accepts a different time', async () => {
    const panel = await open('move');
    const next = slot(15);
    panel.freeTimes.mockResolvedValueOnce({ ...availability, slots: [next] });
    panel.api.reschedule.mockRejectedValueOnce(new ApiError(409, 'taken', 'SLOT_TAKEN'));
    await press(v.moveYes);
    expect(panel.api.reschedule).toHaveBeenCalledWith(visit.id, target.start, expect.any(String));
    expect(panel.onVisit).not.toHaveBeenCalled();
    expect(panel.state.pending).toBeNull();
    expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(v.slotTaken);
    expect(panel.freeTimes).toHaveBeenCalledTimes(2);
    expect([...mockTimes.keys()]).toEqual([next.time]);
    await press(next.time);
    expect(panel.state.moveError).toBe('');
    const moved = { ...visit, ...next };
    panel.api.reschedule.mockResolvedValueOnce(moved);
    await press(v.moveYes);
    expect(panel.api.reschedule).toHaveBeenLastCalledWith(visit.id, next.start, expect.any(String));
    expect(panel.onVisit).toHaveBeenCalledWith(moved);
    expect(panel.state.done).toBe(v.moved);
  });

  describe.each(['move', 'cancel'] as const)('%s', (action) => {
    const move = action === 'move';
    const yes = move ? v.moveYes : v.cancelYes;
    const updated: BookedVisit = move
      ? { ...visit, ...target }
      : { ...visit, status: 'cancelled', canChange: false };
    const done = move ? v.moved : v.cancelled;
    it('applies a confirmed change once on double tap', async () => {
      const panel = await open(action);
      const send = move ? panel.api.reschedule : panel.api.cancel;
      send.mockResolvedValueOnce(updated);
      await press(yes, true);
      expect(send.mock.calls).toEqual([
        [visit.id, ...(move ? [target.start] : []), expect.stringMatching(/.+/)],
      ]);
      expect(panel.onVisit.mock.calls).toEqual([[updated]]);
      expect(panel.state).toMatchObject({ asking: false, moving: false, done });
    });
    it('disables both actions when the deadline passes during confirmation', async () => {
      const panel = await open(action);
      expect(visitActions(visit)).toMatchObject({ move: true, cancel: true });
      const send = move ? panel.api.reschedule : panel.api.cancel;
      send.mockRejectedValueOnce(new ApiError(409, 'late', 'TOO_LATE_TO_CHANGE'));
      await press(yes);
      expect(panel.onVisit.mock.calls).toEqual([[{ ...visit, canChange: false }]]);
      expect(visitActions(panel.onVisit.mock.calls[0]![0] as BookedVisit)).toEqual({
        cancel: false,
        move: false,
        tooLate: true,
      });
      expect(panel.state).toMatchObject({
        asking: false,
        moving: false,
        lateAction: action,
        pending: null,
        done: '',
      });
    });
    it('checks the server on retry without repeating an applied write', async () => {
      const panel = await open(action);
      const send = move ? panel.api.reschedule : panel.api.cancel;
      const offline = new TypeError('offline');
      send.mockRejectedValueOnce(offline);
      panel.api.appointment.mockRejectedValueOnce(offline).mockResolvedValueOnce(updated);
      await press(yes);
      expect(panel.api.appointment.mock.calls).toEqual([[visit.id]]);
      expect(panel.onVisit).not.toHaveBeenCalled();
      expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.network);
      await press(t.retry, true);
      expect(panel.api.appointment.mock.calls).toEqual([[visit.id], [visit.id]]);
      expect(send).toHaveBeenCalledTimes(1);
      expect(panel.onVisit.mock.calls).toEqual([[updated]]);
      expect(panel.state).toMatchObject({
        changeFailure: null,
        done,
        asking: false,
        moving: false,
      });
    });
  });
});
