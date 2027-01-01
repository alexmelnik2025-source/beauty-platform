import { expect, test, type Locator } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { expectHours, setHours } from './schedule-form';

const url = useAuditPreview();
const name = 'Aleksandra Kowalska-Nowak';
test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});

async function tap(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
  await control.tap();
}

test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  const reply = (path: string, json: unknown) =>
    page.route('**' + path, (r) => r.fulfill({ json }));
  const org = '/v1/organizations/org';
  await reply(org + '/members', []);
  await reply(org + '/staff-categories', []);
  await reply(org + '/invitations', [
    {
      id: 'invite',
      status: 'pending',
      role: 'staff',
      staffMemberId: 'staff',
      locationIds: ['loc'],
      email: 'anna@example.org',
      expiresAt: '2030-01-01T00:00:00Z',
    },
  ]);
  await reply(auditBase + '/reports/commissions', { staff: [] });
  await reply(
    auditBase + '/staff',
    [name, 'Anna'].map((displayName, sortOrder) => ({
      id: sortOrder ? 'other' : 'staff',
      displayName,
      sortOrder,
      active: true,
      languages: [],
      serviceIds: [],
      specialties: [],
    })),
  );
  await reply(auditBase + '/staff/staff/time-off', []);
  await reply(auditBase + '/photos/portfolio/staff', []);
  await reply(auditBase + '/staff/staff/working-hours', {
    timezone: 'Europe/Warsaw',
    overrides: [],
    weekly: [{ weekday: 1, intervals: [{ start: '09:00', end: '17:00' }] }],
  });
  await openAuditSalon(page, url());
  const more = page.getByRole('tab', { name: pl.navigation.more, exact: true });
  const size = () =>
    more.getByText(pl.navigation.more).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await more.tap();
  await page.getByRole('button', { name: pl.businessMenu.teamAndHours, exact: true }).tap();
});

test('team access and permission controls fit at double text size', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await tap(button(name));
  const access = button(pl.team.access);
  await expect(access).toContainText(pl.team.invited);
  await tap(access);
  await expectAuditTextFits(button(pl.team.cancelInvitation + ': ' + name));
  await tap(button('‹ ' + pl.team.title));
  await tap(button(pl.navigation.more));
  await tap(button(pl.rights.open));
  await tap(button(pl.rights.addCategory));
  const check = page.getByRole('checkbox').first();
  const checked = await check.getAttribute('aria-checked');
  await tap(check);
  await expect(check).toHaveAttribute('aria-checked', checked === 'true' ? 'false' : 'true');
  await expectAuditTextFits(button(pl.rights.save));
  await tap(check);
  await expect(button(pl.rights.save)).toHaveCount(0);
  await tap(button(pl.rights.cancel));
  await expect(button(pl.rights.addCategory)).toBeVisible();
});

test('team schedule opens a readable week and accepts edits at double text size', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await tap(button(pl.schedule.teamOpen));
  const handle = button(name).locator('..').getByText('≡', { exact: true }).locator('..');
  await handle.scrollIntoViewIfNeeded();
  await expect(handle).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(handle);
  expect((await handle.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await tap(button(name));
  for (const time of [pl.schedule.timeFrom + ' 09:00', pl.schedule.timeTo + ' 17:00'])
    await expectAuditTextFits(button('poniedziałek: ' + time));
  await setHours(page, 'wtorek', '09:00', '17:00');
  await expectHours(page, 'wtorek', '09:00', '17:00');
  await expectAuditTextFits(button(pl.schedule.saveWeek));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
