import { expect, it } from 'vitest';
import type { DailyReport, DailyReportSettings } from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import {
  changedSettings,
  dailySections,
  planPercent,
  toggleSection,
  validDailySettings,
  validReport,
} from '../src/dailyReport';
import { LOCALES } from '../src/i18n';
import { noticeDestination, type Notice } from '../src/notifications';
import { dailyReportWords } from '../src/screens/dailyReportWords';

const settings: DailyReportSettings = {
  version: 3,
  enabled: true,
  email: false,
  granted: true,
  sendTime: null,
  sections: [...dailySections],
};

it('sends only what differs from the saved settings', () => {
  expect(changedSettings(settings, { enabled: true, sendTime: null })).toEqual({});
  expect(changedSettings(settings, { enabled: false, sendTime: '20:30' })).toEqual({
    enabled: false,
    sendTime: '20:30',
  });
  const sections = toggleSection(settings.sections, 'products')!;
  expect(changedSettings(settings, { sections })).toEqual({ sections });
});

it('keeps the order of the report and never leaves it empty', () => {
  const less = toggleSection(dailySections, 'visits')!;
  expect(less).toEqual(['money', 'products', 'unclosed', 'till', 'tomorrow']);
  expect(toggleSection(less, 'visits')).toEqual([...dailySections]);
  expect(toggleSection(['till'], 'till')).toBeNull();
});

it('shows the plan only when the salon has one', () => {
  const money = { revenueGrosze: 396_000, planGrosze: 450_000, occupancyPercent: 53 };
  expect(planPercent(money)).toBe(88);
  expect(planPercent({ ...money, planGrosze: null })).toBeNull();
  expect(planPercent({ ...money, planGrosze: 0 })).toBeNull();
});

it('refuses an incomplete answer instead of showing a missing amount as zero', () => {
  const report: DailyReport = { date: '2027-01-02', currency: 'PLN' };
  expect(validReport(report)).toBe(true);
  expect(validReport(null as unknown as DailyReport)).toBe(false);
  expect(
    validReport({
      ...report,
      money: { planGrosze: null, occupancyPercent: 1 } as unknown as DailyReport['money'],
    }),
  ).toBe(false);
  expect(validDailySettings(settings)).toBe(true);
  expect(validDailySettings({} as DailyReportSettings)).toBe(false);
});

it('opens from its notification and is offered only with access to reports', () => {
  const notice = { type: 'summary.daily', data: { date: '2027-01-02' } } as unknown as Notice;
  expect(noticeDestination(notice, false)).toEqual({ screen: 'dailyReport', date: '2027-01-02' });
  expect(noticeDestination({ ...notice, data: {} } as unknown as Notice, true)).toBeNull();
  expect(businessMenuAccess('owner').dailyReport).toBe(true);
  expect(businessMenuAccess('staff').dailyReport).toBe(false);
  expect(businessMenuAccess('staff', { viewOwnEarnings: true }).dailyReport).toBe(false);
  expect(businessMenuAccess('staff', { viewReports: true }).dailyReport).toBe(true);
});

it('has the words in every language, with the same values to fill in', () => {
  expect(Object.keys(dailyReportWords).sort()).toEqual([...LOCALES].sort());
  const keys = Object.keys(dailyReportWords.pl) as (keyof typeof dailyReportWords.pl)[];
  const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const words of Object.values(dailyReportWords))
    for (const key of keys) {
      expect(words[key].trim()).toBeTruthy();
      expect(slots(words[key])).toEqual(slots(dailyReportWords.pl[key]));
    }
});
