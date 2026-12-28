import { Children, isValidElement, createElement, useState, type ReactNode } from 'react';
import { useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Calendar } from '../src/api';
import { CalendarGesture } from '../src/CalendarGesture';
import { CalendarGrid } from '../src/CalendarGrid';
import { CalendarTimePicker } from '../src/CalendarTimePicker';
import { DICTIONARIES } from '../src/i18n';

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: vi.fn(),
    View: vi.fn((props) => createElement(web.View, props)),
  };
});
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.pl;
const viewport = (width: number) =>
  vi.mocked(useWindowDimensions).mockReturnValue({ width, height: 640, fontScale: 1.3, scale: 1 });
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

it.each([5, 10, 15])(
  'offers %i-minute choices, keeping 24:00 exclusive to the end and preserving an existing off-grid value',
  (step) => {
    viewport(800);
    function options(end: boolean) {
      const label = end ? t.touch.end : t.touch.start;
      const html = renderToStaticMarkup(
        createElement(CalendarTimePicker, {
          t,
          label,
          value: '00:03',
          step,
          end,
          onChange: vi.fn(),
          disabled: false,
        }),
      );
      expect(html).toContain('aria-label="' + label + '"');
      expect(html).toMatch(/<option[^>]*value="00:03"[^>]*selected/);
      return Array.from(html.matchAll(/<option value="([^"]+)"/g), (match) => match[1]);
    }
    const starts = options(false);
    expect(starts).toHaveLength(1440 / step + 1);
    expect(starts.slice(0, 3)).toEqual(['00:00', '00:03', '00:' + String(step).padStart(2, '0')]);
    expect(starts.at(-1)).toBe('23:' + (60 - step));
    expect(options(true)).toEqual([...starts, '24:00']);
  },
);

it('names both wheels and exposes the selected hour and only valid minute at 24:00 with 130% text', () => {
  viewport(320);
  vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]);
  const html = renderToStaticMarkup(
    createElement(CalendarTimePicker, {
      t,
      label: t.touch.end,
      value: '24:00',
      step: 10,
      end: true,
      onChange: vi.fn(),
      disabled: false,
    }),
  );
  for (const unit of [t.touch.hours, t.touch.minutes]) {
    expect(html).toContain('aria-label="' + t.touch.end + ' · ' + unit + '"');
  }
  expect(html).toContain('aria-label="' + t.touch.end + ' · 24:00"');
  for (const name of [t.touch.hours + ' 24', t.touch.minutes + ' 0']) {
    const selected = html.match(new RegExp('<[^>]*aria-label="' + name + '"[^>]*>'))?.[0];
    expect(selected).toContain('aria-pressed="true"');
    expect(selected).toContain('height:58px');
  }
  expect(html).not.toContain('aria-label="' + t.touch.minutes + ' 10"');
});

function renderGrid(version = 1, count = 1, step = 5) {
  const date = '2097-01-02';
  const staff = {
    id: 'a',
    displayName: 'Anna',
    days: [{ date, intervals: [{ start: '00:00', end: '01:00' }] }],
  };
  const time = (value: string) => date + 'T' + value + ':00+01:00';
  const visit: Calendar['appointments'][number] = {
    id: 'visit',
    start: time('00:10'),
    end: time('00:15'),
    blockedUntil: time('00:15'),
    staff,
    service: { id: 'cut', name: 'Strzyżenie' },
    status: 'confirmed',
    date,
    time: '00:10',
    locationId: 'salon',
    source: 'manual',
    customer: null,
    priceGrosze: null,
    discountGrosze: null,
    coupons: [],
    tierDiscount: null,
    staffChosenByClient: false,
    firstVisit: true,
    durationMinutes: 5,
    bufferMinutes: 0,
    note: null,
    wishes: { mood: null, drink: null, note: null },
    holdExpiresAt: null,
    awaitingApproval: false,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
    paidAt: null,
    paymentMethod: null,
    tipGrosze: 0,
    version,
    createdAt: time('00:00'),
  };
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const html = renderToStaticMarkup(
    createElement(CalendarGrid, {
      t,
      date,
      calendar: {
        from: date,
        to: date,
        location: {
          id: 'salon',
          name: 'Salon',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          slotStepMinutes: step,
        },
        staff: Array.from({ length: count }, (_, i) => (i ? { ...staff, id: String(i) } : staff)),
        timeOff: [],
        appointments: [visit],
        blocks: [
          {
            id: 'b',
            staffId: 'a',
            locationId: 'salon',
            start: time('00:40'),
            end: time('00:45'),
            date,
            time: '00:40',
            reason: 'Przerwa',
            deleted: false,
            seriesId: null,
            version,
            updatedAt: time('00:00'),
          },
        ],
      },
      salon: {
        orgId: 'org',
        orgName: 'Org',
        locationId: 'salon',
        locationName: 'Salon',
        role: 'owner',
        currency: 'PLN',
        city: 'Warsaw',
      },
      api,
      filter: null,
      mine: null,
      targets: [{ staffId: 'a' }],
      rights: null,
      onAction: vi.fn(),
      onVisit: vi.fn(),
      refresh: vi.fn(),
      lock: vi.fn(),
    }),
  );
  return { html, api };
}

it('names visits and reasoned blocks in the grid and leaves room for a five-minute row at 130%', () => {
  viewport(320);
  const { html } = renderGrid();
  for (const name of [
    t.visit.title + ' · Strzyżenie 00:10–00:15',
    t.blocks.title + ' · Przerwa 00:40–00:45',
  ]) {
    const control = html.match(new RegExp('<[^>]*aria-label="' + name + '"[^>]*>'))?.[0];
    expect(control).toContain('role="button"');
  }
  expect(html).toContain('height:26px');
});

it('activates the native gesture by screen reader and finishes a held drag using the release coordinate', () => {
  vi.useFakeTimers();
  const onTap = vi.fn(),
    onDrag = vi.fn(),
    onLock = vi.fn();
  renderToStaticMarkup(
    createElement(CalendarGesture, {
      children: null,
      label: '09:00–09:30',
      onTap,
      onDrag,
      onLock,
      onCancel: vi.fn(),
    }),
  );
  const responder = vi.mocked(View).mock.calls.find(([p]) => p.onResponderGrant)![0];
  const at = (pageY: number) =>
    ({ nativeEvent: { pageY, pageX: 50, locationX: 15, locationY: 10 } }) as GestureResponderEvent;
  responder.onAccessibilityAction!({ nativeEvent: { actionName: 'activate' } } as Parameters<
    NonNullable<typeof responder.onAccessibilityAction>
  >[0]);
  responder.onResponderGrant!(at(110));
  vi.advanceTimersByTime(500);
  responder.onResponderRelease!(at(210));
  expect(onTap.mock.calls).toEqual([[0]]);
  expect(onDrag.mock.calls).toEqual([
    [10, 0, false, 15],
    [10, 100, true, 15],
  ]);
  expect(onLock.mock.calls).toEqual([[true], [false]]);
});

it.each([1, 12])(
  'resets the held card on a new version even when its start stays fixed (%i staff)',
  (count) => {
    vi.mocked(useWindowDimensions).mockReturnValue({
      width: 320,
      height: 640,
      fontScale: 2,
      scale: 1,
    });
    function cardKey(version: number) {
      vi.mocked(View).mockClear();
      const { html } = renderGrid(version, count);
      expect(html).toContain('height:40px');
      expect(html.match(/data-testid="calendar-column-/g)).toHaveLength(count);
      let key;
      for (const [props] of vi.mocked(View).mock.calls) {
        if (props.accessibilityLabel !== t.touch.grid) continue;
        Children.forEach(props.children, (child) => {
          if (
            isValidElement<{ testID?: string }>(child) &&
            child.props.testID === 'calendar-visit-visit'
          )
            key = child.key;
        });
      }
      expect(key).toBeTruthy();
      return key;
    }
    expect(cardKey(1)).toEqual(cardKey(1));
    expect(cardKey(2)).not.toEqual(cardKey(1));
  },
);

it('does not lengthen a five-minute visit on a 15-minute grid when the held handle drifts one pixel', () => {
  viewport(320);
  vi.useFakeTimers();
  const { api } = renderGrid(1, 1, 15);
  const save = vi.spyOn(api, 'reschedule').mockImplementation(() => new Promise(() => {}));
  const handle = vi.mocked(View).mock.calls.find(([p]) => p.testID === 'resize-visit')![0];
  const at = (pageY: number) =>
    ({ nativeEvent: { pageX: 50, pageY, locationX: 15, locationY: 1 } }) as GestureResponderEvent;
  handle.onResponderGrant!(at(110));
  vi.advanceTimersByTime(500);
  handle.onResponderRelease!(at(111));
  expect(save).not.toHaveBeenCalled();
});

it.each([100, 550])('does not resize a visit when a second finger lands after %i ms', (delay) => {
  vi.mocked(useWindowDimensions).mockReturnValue({
    width: 320,
    height: 640,
    fontScale: 2,
    scale: 1,
  });
  vi.useFakeTimers();
  const { api } = renderGrid();
  const save = vi.spyOn(api, 'reschedule').mockImplementation(() => new Promise(() => {}));
  const handle = vi.mocked(View).mock.calls.find(([p]) => p.testID === 'resize-visit')![0];
  const at = (pageY: number, ...ids: number[]) =>
    ({
      nativeEvent: {
        pageX: 50,
        pageY,
        locationX: 15,
        locationY: 1,
        touches: ids.map((identifier) => ({ identifier })),
      },
    }) as unknown as GestureResponderEvent;
  handle.onResponderGrant!(at(110, 1));
  vi.advanceTimersByTime(delay);
  handle.onResponderStart?.(at(110, 1, 2));
  vi.advanceTimersByTime(500);
  handle.onResponderRelease!(at(190));
  expect(save).not.toHaveBeenCalled();

  handle.onResponderGrant!(at(110, 3));
  vi.advanceTimersByTime(500);
  handle.onResponderRelease!(at(190));
  expect(save).toHaveBeenCalledOnce();
});
