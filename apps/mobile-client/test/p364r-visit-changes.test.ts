import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type BookedVisit } from '../src/api';
import { formatDay, visitActions } from '../src/format';
import { DICTIONARIES, fill } from '../src/i18n';
import { MoveVisit, useVisitChanges } from '../src/screens/visitChanges';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
};
const controls = new Map<string, Control>();
const texts: ReactNode[] = [];
type Style = {
  padding: number;
  borderWidth: number;
  gap: number;
  flexBasis: number;
  flexWrap: string;
  flexGrow: number;
};
const views = new Map<string, Style>();
const styleNames = vi.hoisted(() => new WeakMap<Style, string>());

vi.mock('react-native', () => ({
  StyleSheet: {
    create: (styles: Record<string, Style>) => {
      for (const [name, style] of Object.entries(styles)) styleNames.set(style, name);
      return styles;
    },
  },
  View: ({ style, children }: { style: Style | Style[]; children: ReactNode }) => {
    const name = styleNames.get(Array.isArray(style) ? style[0]! : style);
    if (name) views.set(name, Array.isArray(style) ? Object.assign({}, ...style) : style);
    return children;
  },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => {
    texts.push(children);
    return null;
  },
}));
vi.mock('../src/ui', () => {
  function ControlButton(props: Control) {
    useLayoutEffect(() => {
      const label = props.accessibilityLabel ?? props.label!;
      controls.set(label, props);
      return () => {
        controls.delete(label);
      };
    }, [props]);
    return null;
  }
  return {
    colors: {},
    Button: ControlButton,
    Chip: ControlButton,
    Pressable: ControlButton,
    ErrorText: () => null,
  };
});

const t = DICTIONARIES.ru;
const evening = {
  date: '2099-01-31',
  time: '23:30',
  start: '2099-01-31T22:30:00Z',
  staffIds: ['ola'],
  discountPercent: null,
};
const midnight = { ...evening, date: '2099-02-01', time: '00:00', start: '2099-01-31T23:00:00Z' };
const visit = {
  date: evening.date,
  time: evening.time,
  start: evening.start,
  id: 'visit',
  end: midnight.start,
  timezone: 'Europe/Warsaw',
  status: 'confirmed',
  canChange: true,
  staff: { id: 'ola', displayName: 'Ola' },
  service: { id: 'cut' },
  salon: { slug: 'salon' },
} as BookedVisit;
const moved = { ...visit, ...midnight, end: '2099-01-31T23:30:00Z' };

let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function press(label: string) {
  const button = controls.get(label);
  if (!button) throw new Error('Missing button: ' + label);
  expect(button.disabled || button.busy).toBeFalsy();
  button.onPress();
}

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
  vi.spyOn(client, 'freeTimes').mockResolvedValue({
    timezone: visit.timezone,
    serviceId: 'cut',
    durationMinutes: 30,
    slots: [{ ...evening, time: '23:00', start: '2099-01-31T22:00:00Z' }, evening, midnight],
  });
  const api = { appointment: vi.fn(), cancel: vi.fn(), reschedule: vi.fn() };
  const onVisit = vi.fn();
  const onUncertain = vi.fn();
  let changes!: ReturnType<typeof useVisitChanges>;
  function Panel() {
    texts.length = 0;
    views.clear();
    changes = useVisitChanges({ client, api, visit, t, onVisit, onUncertain, refresh: vi.fn() });
    return changes.moving ? createElement(MoveVisit, { changes, visit, t, locale: 'ru' }) : null;
  }

  await act(async () => root.render(createElement(Panel)));
  await act(async () => changes.startMoving());
  expect(controls.has(evening.time)).toBe(false);
  expect(controls.has('23:00')).toBe(true);
  expect(controls.has(midnight.time)).toBe(false);
  await act(async () => press(formatDay(midnight.date, 'ru')));
  expect(controls.has('23:00')).toBe(false);
  await act(async () => press(midnight.time));
  return {
    api,
    onVisit,
    onUncertain,
    get state() {
      return changes;
    },
  };
}

it('keeps Warsaw midnight and the same request key when retry and confirm are tapped together', async () => {
  const panel = await open();
  const { reschedule, appointment } = panel.api;
  reschedule.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(moved);
  appointment.mockResolvedValueOnce(visit);
  await act(async () => press(t.visit.moveYes));
  expect(panel.state.changeFailure).toBe('network');
  expect(panel.onVisit).not.toHaveBeenCalled();
  expect(texts).toContain(
    fill(t.visit.moveAsk, { day: formatDay(midnight.date, 'ru'), time: '00:00' }),
  );
  await act(async () => {
    press(t.retry);
    press(t.visit.moveYes);
  });
  expect(reschedule).toHaveBeenCalledTimes(2);
  expect(reschedule).toHaveBeenCalledWith(visit.id, midnight.start, expect.any(String));
  expect(reschedule.mock.calls[1]).toEqual(reschedule.mock.calls[0]);
  expect(panel.onVisit.mock.calls).toEqual([[moved]]);
  expect(panel.state.done).toBe(t.visit.moved);
  expect(panel.state.changeFailure).toBeNull();
  expect(panel.state.moving).toBe(false);
});

it.each(['completed', 'cancelled'] as const)(
  'does not confirm a lost move when the original visit is already %s',
  async (status) => {
    const panel = await open();
    const fresh = { ...visit, status, canChange: false };
    if (status === 'completed') {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(moved.end));
    }
    panel.api.reschedule.mockRejectedValueOnce(new TypeError('offline'));
    panel.api.appointment.mockResolvedValueOnce(fresh);
    await act(async () => press(t.visit.moveYes));
    expect(panel.api.appointment).toHaveBeenCalledWith(visit.id);
    expect(panel.api.reschedule).toHaveBeenCalledTimes(1);
    expect(panel.onVisit).not.toHaveBeenCalled();
    expect(panel.onUncertain).toHaveBeenCalledTimes(1);
    expect(panel.state.done).toBe('');
    expect(panel.state.busy).toBe(false);
    expect(visitActions(fresh)).toEqual({ cancel: false, move: false, tooLate: false });
  },
);

it('allows the two confirmation buttons to wrap inside a 320 px move panel', async () => {
  await open();
  const move = views.get('move')!;
  const question = views.get('ask')!;
  const row = views.get('askButtons')!;
  const button = views.get('askButton')!;
  const innerWidth =
    320 - 2 * (move.padding + move.borderWidth + question.padding + question.borderWidth);
  expect(views.get('options')?.flexWrap).toBe('wrap');
  expect(2 * button.flexBasis + row.gap).toBeGreaterThan(innerWidth);
  expect(row.flexWrap).toBe('wrap');
  expect(button.flexBasis).toBeLessThanOrEqual(innerWidth);
  expect(button.flexGrow).toBe(1);
  expect(controls.has(t.visit.moveNo)).toBe(true);
  expect(controls.has(t.visit.moveYes)).toBe(true);
});
