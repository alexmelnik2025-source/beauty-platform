import { beforeEach, afterEach, expect, it, jest } from '@jest/globals';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { Pressable, View } from 'react-native';
import type { Slot } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { DiscountedTime } from '../src/screens/DiscountedTime';
import { SlotList } from '../src/screens/booking/SlotList';

jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'android', select: (options: { default: unknown }) => options.default },
    StyleSheet: { create: (s: unknown) => s },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    View: jest.fn(children),
    Text: 'span',
    Pressable: jest.fn(children),
  };
});

const slot: Slot = {
  time: '10:00',
  start: '2027-01-02T09:00:00Z',
  date: '2027-01-02',
  staffIds: ['a'],
  discountPercent: 20,
};
const pickTime = jest.fn();
const buttons = () => jest.mocked(Pressable).mock.calls.map(([p]) => p);
function list(slots: Slot[], locale: (typeof LOCALES)[number] = 'pl', busy = false) {
  return render(
    h(SlotList, {
      slots,
      locale,
      t: DICTIONARIES[locale],
      currency: 'PLN',
      slotPrices: new Map([['a', 8000]]),
      busy,
      holdingSlot: busy ? slot : null,
      pickTime,
    }),
  );
}
beforeEach(() => {
  jest.clearAllMocks();
});
afterEach(() => {
  jest.restoreAllMocks();
});

it.each([12.5, '20'])('keeps malformed discount %s out of both time buttons', (value) => {
  const percent = value as number;
  const labels = DICTIONARIES.pl.visit;
  const single = render(
    h(DiscountedTime, {
      time: slot.time,
      percent,
      listPrice: '80 zł',
      labels,
      disabled: false,
      onPress: jest.fn(),
    }),
  );
  const times = list([{ ...slot, discountPercent: percent }]);
  expect(buttons().map((p) => p.accessibilityLabel)).toEqual([
    '10:00 · ' + labels.price + ' 80 zł',
    '10:00',
  ]);
  expect(single).not.toMatch(/line-through|−|%<|undefined/);
  expect(times).not.toMatch(/80|−|%<|undefined/);
});

it('ignores a second tap before busy arrives and allows a later retry', () => {
  const now = jest.spyOn(performance, 'now').mockReturnValue(0);
  list([slot]);
  const press = () => buttons()[0]!.onPress!({} as never);
  press();
  press();
  expect(pickTime).toHaveBeenCalledTimes(1);
  now.mockReturnValue(500);
  press();
  expect(pickTime).toHaveBeenCalledTimes(2);
  expect(pickTime).toHaveBeenLastCalledWith(slot);
});

it.each(LOCALES)(
  'keeps a full-width selected time and its spoken price at 320px and 200%% (%s)',
  (locale) => {
    const t = DICTIONARIES[locale];
    expect(list([slot], locale, true)).toContain('10:00 · −20%');
    expect(jest.mocked(View).mock.calls.flatMap(([p]) => p.style)).toContainEqual({
      width: '100%',
    });
    expect(buttons()[0]).toMatchObject({
      disabled: true,
      accessibilityState: { disabled: true, selected: true },
    });
    expect(buttons()[0]!.accessibilityLabel?.replace(/\s/g, ' ')).toBe(
      ('10:00 · ' + t.visit.price + ' 80 zł · ' + t.visit.discount + ' −20%').replace(/\s/g, ' '),
    );
  },
);

it('skips empty and incomplete times', () => {
  expect(list([])).toBe('');
  expect(list([null, {}, { ...slot, time: '25:00' }] as Slot[])).toBe('');
  expect(buttons()).toHaveLength(0);
});
