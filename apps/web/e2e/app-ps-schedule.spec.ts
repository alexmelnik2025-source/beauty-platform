import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

test.use({ isMobile: true, locale: 'pl-PL', timezoneId: 'Europe/Warsaw' });
const appUrl = useAuditPreview();
for (const width of [320, 390]) {
  test(`schedule groups weekdays and discloses each list independently at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.clock.setFixedTime(new Date('2026-12-07T08:00:00Z'));
    await installAuditSession(page, 'owner');
    const dates = ['2026-12-07', '2026-12-08', '2026-12-09'];
    const intervals = [{ start: '09:00', end: '18:00' }];
    const weekly = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, intervals }));
    const overrides = dates.map((date) => ({
      date,
      intervals: [{ start: '10:00', end: '15:00' }],
    }));
    const hours = { timezone: 'Europe/Warsaw', weekly, overrides };
    const path = '**' + auditBase + '/staff/staff';
    await page.route(path + '/working-hours', (route) => route.fulfill({ json: hours }));
    await page.route(path + '/working-hours/overrides/2026-12-07', (route) => {
      const update = [{ start: '10:00', end: '14:00' }];
      expect(route.request().postDataJSON()).toEqual({ intervals: update });
      overrides[0]!.intervals = update;
      return route.fulfill({ json: hours });
    });
    const leaves = dates.map((date, i) => ({
      id: date,
      start: date + 'T12:00',
      end: date + 'T13:00',
      startsAt: date + 'T11:00:00Z',
      endsAt: date + 'T12:00:00Z',
      note: 'Urlop ' + (i + 1),
    }));
    await page.route(path + '/time-off', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: leaves });
      const body = route.request().postDataJSON();
      expect(body).toEqual({
        start: '2026-12-07T10:00',
        end: '2026-12-07T11:00',
        note: 'Szkolenie',
      });
      const added = {
        ...body,
        id: 'training',
        startsAt: '2026-12-07T09:00:00Z',
        endsAt: '2026-12-07T10:00:00Z',
      };
      leaves.push(added);
      return route.fulfill({ json: added });
    });
    await page.goto(appUrl());
    const s = pl.schedule;
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const text = (value: string) => page.getByText(value, { exact: true });
    await openBusinessMenu(page, s.teamOpen);
    await button('Anna').click();
    const weekdays = text('Pn–Pt');
    await expect(weekdays).toBeVisible();
    const fontSize = () => weekdays.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const before = await fontSize();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    expect(await fontSize()).toBeCloseTo(before * 1.3, 1);
    await expectAuditTextFits(weekdays);
    await expect(text('Sb–Nd')).toBeVisible();
    await button(s.editWeek).click();
    await expect(page.getByRole('textbox', { name: 'poniedziałek', exact: true })).toHaveValue(
      '09:00–18:00',
    );
    await expect(page.getByRole('textbox', { name: 'niedziela', exact: true })).toHaveValue('');
    await button(s.cancel).click();
    await expect(text('10:00–15:00')).toHaveCount(2);
    await expect(text('Urlop 2')).toBeVisible();
    await expect(text('Urlop 3')).toHaveCount(0);
    await button('Pokaż wszystkie').first().click();
    await expect(text('10:00–15:00')).toHaveCount(3);
    await expect(text('Urlop 3')).toHaveCount(0);
    await button('Pokaż mniej').click();
    await button('Pokaż wszystkie').last().click();
    await expectAuditTextFits(text('Urlop 3'));
    await expect(text('10:00–15:00')).toHaveCount(2);
    await button(s.specialAdd).click();
    await page.getByRole('textbox', { name: s.specialHours }).fill('10-14');
    await button(s.specialSave).click();
    await expect(text(s.specialSaved)).toBeVisible();
    await expect(text('10:00–14:00')).toBeVisible();
    await expect(text('10:00–15:00')).toHaveCount(1);
    await expect(weekdays).toBeVisible();
    await button(s.add).click();
    await button(s.partDay).click();
    await page.getByRole('textbox', { name: s.offHours }).fill('10-11');
    await page.getByRole('textbox', { name: s.note }).fill('Szkolenie');
    await button(s.save).click();
    await expect(text(s.added)).toBeVisible();
    await expect(text('Szkolenie')).toBeVisible();
  });
}
