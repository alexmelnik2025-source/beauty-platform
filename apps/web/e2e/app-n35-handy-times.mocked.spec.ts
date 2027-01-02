import { expect, test } from '@playwright/test';
import { handyWords as clientWords } from '../../mobile-client/src/handyTimes';
import { DICTIONARIES as CLIENT } from '../../mobile-client/src/i18n';
import type { Location } from '../../mobile-business/src/api';
import { handyWords } from '../../mobile-business/src/handyTimes';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

const words = handyWords.pl;
const salonUrl = useAuditPreview();
let client: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  client = await serveApp('mobile-client');
});
test.afterAll(() => client?.server.close());

const clocks = ['10:00', '10:15', '10:30', '11:00', '12:45', '13:00'];
/** The server marks the starts that leave no gap. */
const handy = ['10:00', '11:00', '13:00'];
const free = (date: string, staffId: string, marked: boolean) =>
  clocks.map((time) => ({
    date,
    time,
    start: date + 'T' + time + ':00+01:00',
    staffIds: [staffId],
    ...(marked && handy.includes(time) ? { handy: true } : {}),
  }));

for (const theme of ['Classic', 'Midnight'] as const)
  test.describe(theme, () => {
    test.use({ viewport: { width: 320, height: 750 }, isMobile: true, locale: 'pl' });
    test.beforeEach(({ page }) =>
      page.addInitScript((name) => {
        for (const key of ['client.theme', 'business.theme', 'business.theme.user'])
          localStorage.setItem('beauty.' + key, name);
      }, theme),
    );

    test('a client sees up to three suggested times first and every other one below', async ({
      page,
    }, info) => {
      const { path, slot } = await mockBookingSteps(page);
      let marked = true;
      await page.route('**/v1/public/locations/studio-nz/availability?*', (r) =>
        r.fulfill({ json: { slots: free(slot.date, 'Ola', marked) } }),
      );
      await page.goto(client.url + path);
      await enlargeText(page.getByRole('heading', { name: CLIENT.pl.book.chooseMaster }));
      await page.getByRole('button', { name: /^Ola,/ }).click();
      const first = page.getByRole('group', { name: clientWords.pl.recommended, exact: true });
      const rest = page.getByRole('group', { name: clientWords.pl.other, exact: true });
      await expect(first.getByRole('button')).toHaveText(handy);
      await expect(rest.getByRole('button')).toHaveText(
        clocks.filter((time) => !handy.includes(time)),
      );
      await expectFits(page.getByText(clientWords.pl.recommended, { exact: true }));
      for (const time of clocks)
        await expectFits(page.getByRole('button', { name: time, exact: true }));
      await page.screenshot({ path: info.outputPath('n35-client.png') });

      // Without the setting the list stays by parts of the day.
      marked = false;
      await page.reload();
      await page.getByRole('button', { name: /^Ola,/ }).click();
      await expect(page.getByRole('button', { name: '10:15', exact: true })).toBeVisible();
      await expect(first).toHaveCount(0);
      await expect(rest).toHaveCount(0);
      for (const time of clocks)
        await expect(page.getByRole('button', { name: time, exact: true })).toHaveCount(1);
    });

    test('the salon chooses the order of times and sees the client view', async ({
      page,
    }, info) => {
      const t = DICTIONARIES.pl;
      await installAuditSession(page, 'owner');
      await page.goto(salonUrl());
      let salon = (await page.evaluate(
        async (path) => (await fetch(path)).json(),
        auditBase,
      )) as Location;
      const patches: unknown[] = [];
      await page.route('**' + auditBase, (r) => {
        if (r.request().method() === 'PATCH') {
          const { version, ...patch } = r.request().postDataJSON();
          patches.push(patch);
          salon = { ...salon, ...patch, version: version + 1 };
        }
        return r.fulfill({ json: salon });
      });
      salon = { ...salon, handyTimesFirst: false };
      await page.goto(salonUrl());
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(t.navigation.settings).click();
      await enlargeText(page.getByText(words.title, { exact: true }));
      await expectFits(page.getByText(words.title, { exact: true }));
      await page.getByRole('button', { name: new RegExp('^' + words.title) }).click();
      const equal = page.getByRole('radio', { name: words.equal, exact: true });
      const first = page.getByRole('radio', { name: words.handy, exact: true });
      await expect(equal).toBeChecked();
      await expect(page.getByText(words.recommended, { exact: true })).toHaveCount(0);
      await expectFits(first);
      await first.click();
      await expect(first).toBeChecked();
      await expectFits(page.getByText(words.handyHint, { exact: true }));
      await expectFits(page.getByText(words.recommended, { exact: true }));
      await expectFits(page.getByText(words.other, { exact: true }));
      await expect(page.getByRole('heading', { name: words.preview })).toBeVisible();
      await page.screenshot({ path: info.outputPath('n35-settings.png') });
      await button(t.settings.save).click();
      await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
      expect(patches).toEqual([{ handyTimesFirst: true }]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    });

    test('a new visit suggests the same times to the salon', async ({ page }, info) => {
      const n = DICTIONARIES.pl.newVisit;
      const date = '2026-12-15';
      await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
      await installAuditSession(page, 'owner');
      const base = '**' + auditBase;
      const service = {
        id: 'cut',
        name: 'Strzyżenie',
        durationMinutes: 45,
        priceGrosze: 12000,
        active: true,
        sortOrder: 0,
        staffIds: ['Nazar'],
      };
      const nazar = {
        id: 'Nazar',
        displayName: 'Nazar',
        active: true,
        sortOrder: 0,
        serviceIds: ['cut'],
      };
      await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
      await page.route(base + '/staff', (r) => r.fulfill({ json: [nazar] }));
      await page.route(base + '/calendar?*', (r) => {
        const day = new URL(r.request().url()).searchParams.get('from')!;
        return r.fulfill({
          json: {
            from: day,
            to: day,
            location: { id: 'loc', name: 'Studio', timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
            staff: [
              { ...nazar, days: [{ date: day, intervals: [{ start: '10:00', end: '19:00' }] }] },
            ],
            timeOff: [],
            blocks: [],
            appointments: [],
          },
        });
      });
      await page.route(base + '/availability?*', (r) =>
        r.fulfill({
          json: {
            timezone: 'Europe/Warsaw',
            durationMinutes: 45,
            slots: free(new URL(r.request().url()).searchParams.get('from')!, 'Nazar', true),
          },
        }),
      );
      await page.goto(salonUrl());
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      await button(DICTIONARIES.pl.day.actions).click();
      await button(n.title).click();
      await enlargeText(page.getByText('Strzyżenie', { exact: false }).first());
      const option = button(/^Strzyżenie ·/);
      if (await option.count()) await option.click();
      const first = page.getByRole('group', { name: words.recommended, exact: true });
      const rest = page.getByRole('group', { name: words.other, exact: true });
      await expect(first.getByRole('button')).toHaveText(handy);
      await expect(rest.getByRole('button')).toHaveText(
        clocks.filter((time) => !handy.includes(time)),
      );
      await first.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('n35-new-visit.png') });
      for (const time of clocks) await expectFits(button(time));
    });
  });
