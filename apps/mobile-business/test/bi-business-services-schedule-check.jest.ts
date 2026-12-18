import { expect, it } from '@jest/globals';
import { businessMenuAccess } from '../src/businessMenu';
import { weeklyBody, weekInputs } from '../src/hours';
import { newService, newServiceForm } from '../src/services';
import { staffLanguageCodes } from '../src/staffLanguageCodes';
import { LOCALES, DICTIONARIES } from '../src/i18n';

it('keeps the weekday of an invalid shift after a day off and preserves a break', () => {
  const week = weekInputs({ weekly: [] });
  expect(weeklyBody(week)).toEqual({ ok: true, days: [] });
  week[2] = '9-12, 13-18';
  week[6] = '18-10';
  expect(weeklyBody(week)).toEqual({ ok: false, weekday: 6 });
  week[6] = '';
  expect(weeklyBody(week)).toEqual({
    ok: true,
    days: [
      {
        weekday: 2,
        intervals: [
          { start: '09:00', end: '12:00' },
          { start: '13:00', end: '18:00' },
        ],
      },
    ],
  });
});

it('limits team editing to management or an explicit grant', () => {
  expect(businessMenuAccess('staff')).toMatchObject({
    team: false,
    services: false,
    schedule: true,
  });
  expect(businessMenuAccess('staff', { manageTeam: true }).team).toBe(true);
  for (const role of ['owner', 'manager'] as const)
    expect(businessMenuAccess(role)).toMatchObject({ team: true, services: true });
});

it.each(LOCALES)('has localized field errors and a readable language summary in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const form = { ...newServiceForm([], []), name: 'A'.repeat(100), price: '100 000,01' };
  expect(newService(form)).toEqual({ ok: false, problem: 'price' });
  expect(t.services.problem.price.trim()).toBeTruthy();
  expect(newService({ ...form, price: '100 000,00' })).toMatchObject({
    ok: true,
    service: { priceGrosze: 10000000 },
  });
  expect(staffLanguageCodes([], locale)).toBeNull();
  const summary = staffLanguageCodes(['uk', 'en', 'be', 'ru', 'pl'], locale);
  expect(summary?.text).toBe('PL UA RU BY EN');
  expect(summary?.label.split(', ')).toHaveLength(5);
});
