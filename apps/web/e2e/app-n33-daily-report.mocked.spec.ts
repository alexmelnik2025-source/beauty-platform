import { expect, test, type Page } from '@playwright/test';
import type { DailyReport, DailyReportSettings } from '../../mobile-business/src/api';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { alertSettingsWords } from '../../mobile-business/src/screens/staffAlertSettingsWords';
import { dailyReportWords } from '../../mobile-business/src/screens/dailyReportWords';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.pl;
const w = dailyReportWords.pl;
const date = '2027-01-02';
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const toggle = (page: Page, name: string) => page.getByRole('switch', { name, exact: true });

const full: DailyReport = {
  date,
  currency: 'PLN',
  money: { revenueGrosze: 396_000, planGrosze: null, occupancyPercent: 53 },
  visits: { total: 20, completed: 19, noShow: 1, cancelled: 2 },
  products: { quantity: 7, totalGrosze: 34_300 },
  unclosed: { total: 1, visits: [{ appointmentId: 'v1', time: '16:00', staffName: 'Nazar' }] },
  till: { closed: false },
  tomorrow: { date: '2027-01-03', visits: 8, occupancyPercent: 44 },
};
const own: DailyReportSettings = {
  version: 0,
  enabled: false,
  email: false,
  granted: true,
  sendTime: null,
  sections: ['money', 'visits', 'products', 'unclosed', 'till', 'tomorrow'],
};

async function mockNotice(page: Page, report: () => DailyReport) {
  const notice = {
    id: 'n1',
    organizationId: 'org',
    type: 'summary.daily',
    appointmentId: null,
    createdAt: date + 'T19:30:00Z',
    read: true,
    data: { locationId: 'loc', date, time: '20:30' },
  };
  await page.route(/\/v1\/me\/notifications(\?|$)/, (r) => r.fulfill({ json: [notice] }));
  await page.route('**' + auditBase + '/daily-report?*', (r) => r.fulfill({ json: report() }));
}

/** Each person's settings as the server keeps them; `writes` are the changes it got. */
async function mockSettings(page: Page) {
  const people: Record<string, DailyReportSettings> = {
    '': own,
    marta: { ...own, granted: false },
    nazar: { ...own, granted: false },
  };
  const writes: { id: string; body: unknown }[] = [];
  await page.route('**' + auditBase + '/daily-report/settings*', (r) => {
    const id = new URL(r.request().url()).searchParams.get('membershipId') ?? '';
    if (r.request().method() === 'PUT') {
      const body = r.request().postDataJSON() as Partial<DailyReportSettings>;
      writes.push({ id, body });
      if (body.version !== people[id]!.version)
        return r.fulfill({
          status: 409,
          json: { error: { code: 'VERSION_CONFLICT', message: 'Reload', details: [] } },
        });
      people[id] = { ...people[id]!, ...body, version: body.version! + 1 };
    }
    return r.fulfill({ json: people[id] });
  });
  const member = (id: string, name: string, viewReports: boolean, role = 'manager') => ({
    membershipId: id,
    user: { id, name, email: id + '@example.com' },
    role,
    access: role,
    status: 'active',
    locationIds: ['loc'],
    staffCategoryId: null,
    overrides: {},
    permissions: { viewReports },
  });
  await page.route('**/v1/organizations/org/members', (r) =>
    r.fulfill({
      json: [
        member('me', 'Anna', true, 'owner'),
        member('marta', 'Marta Kowalska', true),
        member('nazar', 'Nazar', false, 'staff'),
      ],
    }),
  );
  return { people, writes };
}

async function openSettings(page: Page) {
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(page, t.navigation.settings).click();
  await page.getByRole('button', { name: new RegExp('^' + w.title) }).click();
  await expect(page.getByRole('heading', { name: w.title, exact: true })).toBeVisible();
}

for (const theme of ['Classic', 'Midnight'] as const)
  test.describe(theme, () => {
    test.use({
      viewport: { width: 320, height: 800 },
      isMobile: true,
      locale: 'pl',
      timezoneId: 'Europe/Warsaw',
    });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((name) => {
        for (const key of ['business.theme', 'business.theme.user'])
          localStorage.setItem('beauty.' + key, name);
      }, theme);
      await page.clock.setFixedTime(new Date(date + 'T20:00:00Z'));
    });

    test('the notification opens the day and leads to what is left to do', async ({
      page,
    }, info) => {
      await installAuditSession(page, 'owner');
      let report = full;
      await mockNotice(page, () => report);
      await mockSettings(page);
      await page.goto(url());
      await button(page, new RegExp('^' + t.notifications.open))
        .first()
        .click();
      await page.getByRole('button', { name: new RegExp('^' + w.title + '.+') }).click();
      const title = page.getByRole('heading', { name: /2 stycznia/i });
      await expect(title).toBeVisible();
      await enlargeText(title);
      await expect(page.getByLabel(/^Zarobione: 3960,00\szł$/)).toBeVisible();
      await expect(page.getByLabel(w.busy + ': 53%', { exact: true })).toBeVisible();
      // The salon has no plan yet, so nothing is made up.
      await expect(page.getByText(w.plan, { exact: true })).toHaveCount(0);
      await expect(page.getByText('19 z 20', { exact: true })).toBeVisible();
      await expect(page.getByText('Zakończone: 19 · Nieobecności: 1')).toBeVisible();
      const settle = button(page, 'Rozlicz: Nierozliczone wizyty: 1, Nazar, 16:00');
      const till = button(page, 'Zamknij: ' + w.till);
      for (const label of [settle, till, page.getByText('8 wizyt', { exact: true })]) {
        await label.scrollIntoViewIfNeeded();
        await expect(label).toBeVisible();
      }
      await expectFits(page.getByText(w.rights, { exact: true }));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await page.screenshot({ path: info.outputPath('n33-report.png') });

      // Coming back reads the day again: what was done is gone from the list.
      await till.click();
      await expect(title).toHaveCount(0);
      report = { ...full, unclosed: { total: 0, visits: [] }, till: { closed: true } };
      await button(page, /^‹|^Wróć/)
        .first()
        .click();
      await expect(title).toBeVisible();
      await expect(page.getByText(w.todo, { exact: true })).toHaveCount(0);
      await expect(page.getByText(w.tomorrow, { exact: true })).toBeVisible();

      await button(page, w.title + ': ' + t.navigation.settings).click();
      await expect(toggle(page, w.title)).not.toBeChecked();
      await button(page, '‹ ' + w.title).click();
      await expect(title).toBeVisible();
    });

    test('the owner chooses the time, the place, the points and who else gets it', async ({
      page,
    }, info) => {
      await installAuditSession(page, 'owner');
      const { writes } = await mockSettings(page);
      await openSettings(page);
      await expect(toggle(page, w.title)).not.toBeChecked();
      await enlargeText(page.getByText(w.show, { exact: true }));
      await expect(button(page, t.settings.save)).toHaveCount(0);

      await toggle(page, w.title).click();
      await button(page, `${w.when}: ${w.halfHour}`).click();
      await page.getByRole('radio', { name: w.chosen, exact: true }).click();
      await expect(
        page.getByRole('group', { name: new RegExp('^' + w.when) }).first(),
      ).toBeVisible();
      await page.screenshot({ path: info.outputPath('n33-when.png') });
      await button(page, t.settings.close).click();
      await expect(button(page, w.when + ': 21:00')).toBeVisible();
      await button(page, `${w.where}: ${w.phone}`).click();
      await page.getByRole('radio', { name: w.phoneMail, exact: true }).click();
      await expect(button(page, `${w.where}: ${w.phoneMail}`)).toBeVisible();
      await toggle(page, 'Produkty').click();

      // Only people who may see reports can get it.
      await expect(toggle(page, 'Nazar')).toHaveCount(0);
      await toggle(page, 'Marta Kowalska').click();
      await expectFits(page.getByText(w.lock, { exact: true }));
      await expectFits(page.getByText(w.whoHint, { exact: true }));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await page.screenshot({ path: info.outputPath('n33-settings.png') });

      await button(page, t.settings.save).click();
      await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
      await expect(button(page, t.settings.save)).toHaveCount(0);
      expect(writes).toEqual([
        {
          id: '',
          body: {
            version: 0,
            enabled: true,
            email: true,
            sendTime: '21:00',
            sections: ['money', 'visits', 'unclosed', 'till', 'tomorrow'],
          },
        },
        { id: 'marta', body: { version: 0, granted: true, enabled: true } },
      ]);
    });
  });

test('a change made elsewhere is shown and the own one stays; the last point cannot go', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const { people, writes } = await mockSettings(page);
  people[''] = { ...own, sections: ['till'] };
  await openSettings(page);
  await toggle(page, w.tillShort).click();
  await expect(page.getByText(w.keepOne, { exact: true })).toBeVisible();
  await expect(toggle(page, w.tillShort)).toBeChecked();

  await toggle(page, w.title).click();
  people[''] = { ...people['']!, version: 5, email: true };
  await button(page, t.settings.save).click();
  await expect(page.getByText(alertSettingsWords.pl.conflict, { exact: true })).toBeVisible();
  await expect(button(page, `${w.where}: ${w.phoneMail}`)).toBeVisible();
  await expect(toggle(page, w.title)).toBeChecked();
  await button(page, t.settings.save).click();
  await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
  expect(writes.map(({ body }) => body)).toEqual([
    { version: 0, enabled: true },
    { version: 5, enabled: true },
  ]);

  // Leaving with a change asks first.
  await toggle(page, w.title).click();
  await button(page, '‹ ' + t.navigation.settings).click();
  await expect(page.getByText(w.changed, { exact: true })).toBeVisible();
  await button(page, t.settings.dontSave).click();
  await expect(page.getByText(t.salon.rules, { exact: true }).first()).toBeVisible();
});

test('a specialist without the owner’s permission learns why there is no report', async ({
  page,
}) => {
  await installAuditSession(page, 'staff', { viewReports: true });
  await mockNotice(page, () => full);
  for (const path of ['/daily-report?*', '/daily-report/settings*'])
    await page.route('**' + auditBase + path, (r) =>
      r.fulfill({
        status: 403,
        json: { error: { code: 'FORBIDDEN', message: 'Forbidden', details: [] } },
      }),
    );
  await page.goto(url());
  await button(page, new RegExp('^' + t.notifications.open))
    .first()
    .click();
  await button(page, w.title).last().click();
  await expect(page.getByText(w.noAccess, { exact: true })).toBeVisible();
  await expect(page.getByRole('switch')).toHaveCount(0);
});
