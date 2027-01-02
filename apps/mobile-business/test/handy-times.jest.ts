import { beforeEach, expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { handyFirst, handyWords } from '../src/handyTimes';
import { LOCALES } from '../src/i18n';
import { freeTimes } from '../src/newVisit';
import type { Availability, Location } from '../src/api';
import { HandyTimesSection } from '../src/screens/HandyTimesSection';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';

type NodeProps = { children?: ReactNode; accessibilityLabel?: string; onPress?: () => void };
const mockChoice = jest.fn((props: NodeProps) => props.children);
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: NodeProps) => children,
  Pressable: (props: NodeProps) => mockChoice(props),
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
beforeEach(() => {
  mockChoice.mockClear();
});

const slot = (time: string, handy?: boolean) => ({
  time,
  start: `2030-01-15T${time}:00Z`,
  ...(handy === undefined ? {} : { handy }),
});

it('takes up to three handy times to the top and hides none', () => {
  const day = [
    ...[slot('09:00', true), slot('09:15', false), slot('10:00', true), slot('11:00', true)],
    slot('12:00', true),
  ];
  const { recommended, other } = handyFirst(day)!;
  expect(recommended.map((s) => s.time)).toEqual(['09:00', '10:00', '11:00']);
  expect(other.map((s) => s.time)).toEqual(['09:15', '12:00']);
  expect(handyFirst([slot('09:00'), slot('09:15', false)])).toBeNull();
  expect(handyFirst([])).toBeNull();
});

it('a new visit keeps the mark of the server', () => {
  const availability = {
    serviceId: 'cut',
    timezone: 'UTC',
    durationMinutes: 60,
    slots: [slot('09:00', true), slot('09:15')].map((s) => ({
      ...s,
      date: '2030-01-15',
      staffIds: ['anna'],
    })),
  } as unknown as Availability;
  expect(freeTimes(availability, 'anna', '2030-01-15')).toEqual([
    slot('09:00', true),
    slot('09:15'),
  ]);
});

it('offers two choices and shows what the client sees', () => {
  const draft = new SalonDraft(settingsForm({ slotStepMinutes: 15 } as unknown as Location));
  const show = () =>
    renderToStaticMarkup(createElement(HandyTimesSection, { draft, locale: 'pl' }));
  const before = show();
  expect(before).toContain('Wszystkie godziny równo');
  expect(before).not.toContain('Polecane godziny');
  // "Tylko bez luk" was not approved.
  expect(mockChoice).toHaveBeenCalledTimes(2);
  mockChoice.mock.calls.find(([p]) => p.accessibilityLabel === 'Najpierw wygodne')![0].onPress!();
  expect(draft.edits).toEqual({ handyTimesFirst: true });
  const after = show();
  expect(after.indexOf('Polecane godziny')).toBeLessThan(after.indexOf('11:00'));
  expect(after.indexOf('16:00')).toBeLessThan(after.indexOf('Inne godziny'));
  expect(after.indexOf('Inne godziny')).toBeLessThan(after.indexOf('15:15'));
});

it('has the words in every language', () => {
  expect(Object.keys(handyWords).sort()).toEqual([...LOCALES].sort());
  for (const words of Object.values(handyWords))
    for (const key of Object.keys(handyWords.pl) as (keyof typeof words)[])
      expect(words[key].trim()).toBeTruthy();
});
