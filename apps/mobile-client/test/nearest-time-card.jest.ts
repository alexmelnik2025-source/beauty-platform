import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ClientApi, PublicLocation } from '../src/api';
import { DICTIONARIES, LANGUAGE_NAMES } from '../src/i18n';
import { distanceKm } from '../src/location';
import { NearestTime } from '../src/screens/NearestTime';
import { nearestWords } from '../src/screens/nearestWords';
import { ServiceCard } from '../src/screens/ServiceCard';

type NodeProps = { children?: ReactNode; numberOfLines?: number };
type ButtonProps = NodeProps & {
  label?: string;
  a11yLabel?: string;
  onPress: () => void;
  'aria-expanded'?: boolean;
};
const mockButton = jest.fn((props: ButtonProps) => props.children);
const mockText = jest.fn((props: NodeProps) => props.children);
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: NodeProps) => children,
  Text: (props: NodeProps) => mockText(props),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: NodeProps) => children,
  Button: (props: ButtonProps) => mockButton(props),
  Pressable: (props: ButtonProps) => mockButton(props),
}));
jest.mock('../src/SalonPhotos', () => ({ PhotoThumbnail: () => null }));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => false }));

const salon = { slug: 'studio', timezone: 'Europe/Warsaw' } as PublicLocation;
const nearest = {
  start: '2030-01-15T16:15:00Z',
  date: '2030-01-15',
  time: '17:15',
  priceGrosze: 14000,
  discountPercent: null,
  serviceId: 'cut',
  serviceName: 'Strzyżenie',
  staffId: 'nazar',
  staffName: 'Nazar',
  durationMinutes: 60,
};
const onBook = jest.fn();
let root: Root;
beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2030-01-15T10:00:00Z') });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
    createTextNode: () => ({}),
  });
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: ownerDocument.defaultView,
    document: ownerDocument,
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
      insertBefore: () => undefined,
      appendChild: () => undefined,
      removeChild: () => undefined,
      set textContent(_: string) {},
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.clearAllMocks();
  jest.useRealTimers();
  for (const key of ['IS_REACT_ACT_ENVIRONMENT', 'window', 'document'])
    Reflect.deleteProperty(globalThis, key);
});
const show = (answer: () => Promise<unknown>) =>
  act(async () =>
    root.render(
      createElement(NearestTime, {
        api: { nearestTime: answer } as unknown as ClientApi,
        t: DICTIONARIES.pl,
        locale: 'pl',
        salon,
        onBook,
      }),
    ),
  );
const texts = () => mockText.mock.calls.map(([{ children }]) => [children].flat().join(''));

it('says when and with whom, and opens the booking with exactly this time held', async () => {
  await show(async () => ({ today: '2030-01-15', currency: 'PLN', nearest }));
  expect(texts()).toContain('Dziś 17:15 · Nazar');
  const button = mockButton.mock.lastCall![0];
  expect(button).toMatchObject({ label: 'Umów', a11yLabel: 'Umów, Dziś 17:15, Nazar, Strzyżenie' });
  button.onPress();
  expect(onBook).toHaveBeenCalledWith({
    serviceId: 'cut',
    staffId: 'nazar',
    at: {
      start: nearest.start,
      date: nearest.date,
      time: nearest.time,
      staffIds: ['nazar'],
      discountPercent: null,
    },
    holdForGuest: true,
  });
});

it.each<[string, () => Promise<unknown>]>([
  ['nothing is free', async () => ({ today: '2030-01-15', currency: 'PLN', nearest: null })],
  ['there is no answer', () => Promise.reject(new Error('offline'))],
  [
    'a kept time has passed',
    async () => ({
      today: '2030-01-15',
      currency: 'PLN',
      nearest: { ...nearest, start: '2030-01-15T09:00:00Z' },
    }),
  ],
])('shows nothing when %s', async (_, answer) => {
  await show(answer);
  expect(mockText).not.toHaveBeenCalled();
});

it('shows the description of a service; a long one unfolds without booking', async () => {
  const onPress = jest.fn();
  const card = (description: string) =>
    act(async () =>
      root.render(
        createElement(ServiceCard, {
          service: {
            id: 'cut',
            name: 'Strzyżenie',
            description,
            priceGrosze: 1000,
            durationMinutes: 30,
          } as never,
          t: DICTIONARIES.pl,
          locale: 'pl',
          currency: 'PLN',
          onPress,
        }),
      ),
    );
  await card('Mycie i modelowanie');
  expect(texts()).toContain('Mycie i modelowanie');
  expect(mockButton).toHaveBeenCalledTimes(1);
  const long = 'Konsultacja, mycie, strzyżenie i modelowanie. '.repeat(4).trim();
  await card(long);
  const text = () => mockText.mock.calls.findLast(([p]) => p.children === long)![0];
  expect(text().numberOfLines).toBe(2);
  const more = mockButton.mock.calls.findLast(([p]) => 'aria-expanded' in p)![0];
  expect(more['aria-expanded']).toBe(false);
  await act(async () => more.onPress());
  expect(text().numberOfLines).toBeUndefined();
  expect(onPress).not.toHaveBeenCalled();
});

it('counts the distance on the phone', () => {
  const warsaw = { latitude: 52.2297, longitude: 21.0122 };
  expect(distanceKm(warsaw, warsaw)).toBe(0);
  expect(distanceKm(warsaw, { latitude: 50.0647, longitude: 19.945 })).toBeCloseTo(252, 0);
});

it('has the heading in every language', () => {
  expect(Object.keys(nearestWords).sort()).toEqual(Object.keys(LANGUAGE_NAMES).sort());
});
