import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ComponentProps } from 'react';
import { DICTIONARIES } from '../src/i18n';
import {
  isReportRange,
  pickReportDay,
  type DraftRange,
  type RangeSide,
} from '../src/reportCalendar';
import { ReportPeriodForm } from '../src/screens/ReportPeriodForm';
import { reportPeriodWords } from '../src/screens/reportPeriodWords';
import { Pressable } from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

const t = DICTIONARIES.pl;
const choose = reportPeriodWords.pl.choose;

function fields(range: DraftRange, active?: RangeSide | null) {
  const form = ReportPeriodForm({
    range,
    active,
    today: '2027-01-05',
    locale: 'pl',
    t,
    onPress: jest.fn(),
  });
  return Children.toArray(form.props.children).map((field) => {
    if (!isValidElement<ComponentProps<typeof Pressable>>(field) || field.type !== Pressable)
      throw new Error('Expected a report date button');
    const { testID, accessibilityLabel, accessibilityState } = field.props;
    return [testID, accessibilityLabel, accessibilityState?.selected];
  });
}

it('distinguishes an empty closed form from picking a start date', () => {
  const empty = { from: null, to: null };
  expect(fields(empty)).toEqual([
    ['report-from', `${t.schedule.from}: ${choose}`, undefined],
    ['report-to', `${t.schedule.to}: ${choose}`, undefined],
  ]);
  expect(fields(empty, 'from')).toEqual([
    ['report-from', `${t.schedule.from}: ${choose}`, true],
    ['report-to', `${t.schedule.to}: ${choose}`, false],
  ]);
});

it('clears the old end and keeps the end field active when editing back into December', () => {
  const saved = { from: '2027-01-02', to: '2027-01-05' };
  const restart = pickReportDay(saved, 'to', '2026-12-31');
  expect(isReportRange(restart.draft)).toBe(false);
  expect(fields(restart.draft, restart.active)).toEqual([
    ['report-from', `${t.schedule.from}: 31 grudnia 2026`, false],
    ['report-to', `${t.schedule.to}: ${choose}`, true],
  ]);

  const done = pickReportDay(restart.draft, restart.active, '2027-01-01');
  expect(isReportRange(done.draft)).toBe(true);
  expect(fields(done.draft, done.active)).toEqual([
    ['report-from', `${t.schedule.from}: 31 grudnia 2026`, false],
    ['report-to', `${t.schedule.to}: 1 stycznia 2027`, false],
  ]);
});
