import { expect, test, type Locator } from '@playwright/test';
import { weekdayName } from '../../mobile-business/src/day';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { ru } from '../../mobile-business/src/locales/ru';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { expectHours, hoursRow } from './schedule-form';

const url = useAuditPreview();
const name = 'Anna Kowalska-Nowak';
const intervals = [
  { start: '09:00', end: '12:00' },
  { start: '13:00', end: '18:00' },
];

async function readable(item: Locator) {
  await item.scrollIntoViewIfNeeded();
  await expect(item).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(item);
  const capsule = item.page().getByRole('tablist').locator('..');
  if (await capsule.isVisible()) {
    const box = (await item.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await capsule.boundingBox())!.y);
  }
}

async function target(item: Locator) {
  await readable(item);
  await expect(item).toHaveAccessibleName(/\S/);
  const box = (await item.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

for (const locale of ['pl', 'ru'] as const) {
  const t = { pl, ru }[locale];
  for (const width of [320, 390]) {
    test.describe(locale + ' at ' + width + 'px and 130% text', () => {
      test.use({ viewport: { width, height: 740 }, locale, isMobile: true });
      for (const role of ['owner', 'staff'] as const) {
        test(role + ' can read the team, languages and weekly hours', async ({ page }) => {
          await installAuditSession(page, role, { manageTeam: true });
          const staff = {
            id: 'staff',
            userId: role === 'staff' ? 'user' : null,
            displayName: name,
            active: true,
            languages: ['pl', 'ru', 'en'],
            serviceIds: [],
            specialties: [],
            sortOrder: 0,
          };
          await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: [staff] }));
          for (const path of [
            '/v1/organizations/org/members',
            '/v1/organizations/org/invitations',
            auditBase + '/staff/staff/time-off',
            auditBase + '/photos/portfolio/staff',
          ]) {
            await page.route('**' + path, (r) => r.fulfill({ json: [] }));
          }
          await page.route('**' + auditBase + '/staff/staff/working-hours', (r) =>
            r.fulfill({
              json: {
                timezone: 'Europe/Warsaw',
                overrides: [],
                weekly: [{ weekday: 1, intervals }],
              },
            }),
          );
          const button = (label: string) => page.getByRole('button', { name: label, exact: true });
          const label = (value: string) => page.getByText(value, { exact: true });
          const screenFits = async () => {
            await expect(page.locator('body')).not.toContainText('undefined');
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
          };
          await page.goto(url());
          const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
          const font = () =>
            more
              .getByText(t.navigation.more)
              .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const normal = await font();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          expect(await font()).toBeCloseTo(normal * 1.3, 1);
          await more.click();
          const team = button(t.businessMenu.teamAndHours);
          await target(team);
          await team.click();
          await readable(label(name));
          if (role === 'owner') await button(name).click();
          const summary =
            locale === 'pl'
              ? 'Mówi: polski, rosyjski, angielski'
              : 'Говорит: по-польски, по-русски, по-английски';
          await readable(label('PL RU EN'));
          await expect(label('PL RU EN')).toHaveAttribute('aria-label', summary);
          const languages = button(name + ' · ' + t.team.languages + ' · ' + summary);
          if (role === 'owner') {
            await target(languages);
            await languages.click();
            const group = page.getByRole('group', { name: t.team.languages });
            for (const option of await group.getByRole('checkbox').all()) await target(option);
            await expect(group.getByRole('checkbox', { name: 'Русский' })).toBeChecked();
            await target(group.getByRole('button', { name: t.profile.save }));
          } else {
            await expect(languages).toHaveCount(0);
          }
          await screenFits();
          if (role === 'owner') {
            await button('‹ ' + t.team.title).click();
            await target(button(t.schedule.teamOpen));
            await button(t.schedule.teamOpen).click();
            await target(button(name));
            await button(name).click();
            await readable(label(fill(t.schedule.staffTitle, { name })));
            await readable(page.getByRole('heading', { name: t.staffProfile.title, exact: true }));
          } else {
            await button(t.team.back).click();
            await target(button(t.schedule.open));
            await button(t.schedule.open).click();
            await readable(label(t.schedule.readOnly));
            await expect(button(t.schedule.saveWeek)).toHaveCount(0);
          }
          for (let day = 1; day <= 7; day++) {
            const name = weekdayName(day, locale);
            const row = role === 'owner' ? hoursRow(page, name) : label(name).locator('..');
            await readable(row);
            if (role === 'owner' && day === 1) {
              await expectHours(page, name, '09:00', '18:00', t);
              await expect(row).toContainText(t.schedule.break + ' 12:00–13:00');
            } else
              await expect(row).toContainText(
                day === 1 ? '09:00–12:00, 13:00–18:00' : t.schedule.dayOff,
              );
          }
          if (role === 'owner') await target(button(t.schedule.absence));
          else await readable(label(t.schedule.noTimeOff));
          await screenFits();
        });
      }
    });
  }
}
