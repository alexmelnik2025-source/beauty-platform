import { beforeEach, expect, it, jest } from '@jest/globals';
import { createElement as h, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import type { Slot } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { SlotList } from '../src/screens/booking/SlotList';
import { DiscountedTime } from '../src/screens/DiscountedTime';
import { ServiceCard } from '../src/screens/ServiceCard';

const mockButtons: {
  children: ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
  style: unknown;
}[] = [];
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: (typeof mockButtons)[number]) => {
    mockButtons.push(props);
    return props.children;
  },
}));
jest.mock('../src/SalonPhotos', () => ({ PhotoThumbnail: () => null }));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (s: unknown) => s },
  View: ({ children, style }: { children: ReactNode; style: object }) =>
    h('div', { style: Object.assign({}, ...[style].flat()) }, children),
  Text: ({ children }: { children: ReactNode }) => h('span', null, children),
}));

const midnight: Slot = {
  date: '2027-01-01',
  time: '00:00',
  start: '2026-12-31T23:00:00Z',
  staffIds: ['a'],
  discountPercent: 20,
};
const common = { t, currency: 'PLN', locale: 'pl' } as const;
const pickTime = jest.fn();
function list(slots?: Partial<Slot>[], busy = false) {
  return render(
    h(SlotList, {
      ...common,
      slots: slots as Slot[] | undefined,
      busy,
      holdingSlot: busy ? midnight : null,
      slotPrices: new Map([['a', 8000]]),
      pickTime,
    }),
  );
}
beforeEach(() => {
  mockButtons.length = 0;
  pickTime.mockClear();
});

it('leaves empty days and entries without a usable start out of the list', () => {
  expect(list()).toBe('');
  expect(list([])).toBe('');
  expect(
    list([{ time: '00:00' }, { ...midnight, start: ' ' }, { ...midnight, time: '24:00' }]),
  ).toBe('');
  expect(mockButtons).toHaveLength(0);
});

it('keeps salon midnight in the morning and announces the selected busy slot at 200%', () => {
  const html = list([midnight], true);
  expect(html).toContain(t.book.morning);
  expect(html).toContain('width:100%');
  expect(html).toContain('00:00 · −20%');
  expect(mockButtons[0]).toMatchObject({
    accessibilityRole: 'button',
    disabled: true,
    accessibilityState: { disabled: true, selected: true },
  });
  expect(mockButtons[0]!.accessibilityLabel.replace(/\s/g, ' ')).toBe(
    `00:00 · ${t.visit.price} 80 zł · ${t.visit.discount} −20%`,
  );
});

it('keeps the time without guessing a common price when staff data is missing', () => {
  const slot = { ...midnight, staffIds: undefined };
  list([slot]);
  expect(mockButtons[0]!.accessibilityLabel).toBe(`00:00 · ${t.visit.discount} −20%`);
  mockButtons[0]!.onPress();
  expect(pickTime).toHaveBeenCalledWith(slot);
});

it.each([-1, 101])('omits invalid discount %s from visible and spoken time', (discountPercent) => {
  expect(list([{ ...midnight, discountPercent }])).toContain('00:00</span>');
  expect(mockButtons[0]!.accessibilityLabel).toBe('00:00');
});

it('opens a long service once on a double tap and keeps its full name at 200%', () => {
  const name = 'Koloryzacja'.repeat(30);
  const service = { id: 'a', name } as ComponentProps<typeof ServiceCard>['service'];
  const onPress = jest.fn();
  expect(render(h(ServiceCard, { ...common, service, onPress }))).toContain(name);
  const button = mockButtons[0]!;
  expect(button.accessibilityLabel).toBe(name);
  expect(button.style).toContainEqual(expect.objectContaining({ flexDirection: 'column' }));
  button.onPress();
  button.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('opens discounted midnight once on a double tap at 200%', () => {
  const onPress = jest.fn();
  render(
    h(DiscountedTime, { time: '00:00', percent: 20, labels: t.visit, disabled: false, onPress }),
  );
  const button = mockButtons[0]!;
  expect(button.accessibilityLabel).toBe(`00:00 · ${t.visit.discount} −20%`);
  expect(button.style).toContainEqual({ width: '100%' });
  button.onPress();
  button.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});
