import { expect, test } from '@playwright/test';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const path = '**' + auditBase + '/cancellation-guard';
const settings = {
  enabled: true,
  maxChanges: 2,
  windowHours: 36,
  lateCancelMinutes: 60,
  maxNoShows: 2,
  action: 'approval',
  version: 1,
};
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ locale });
    test('concurrent guard edits keep the edited cutoff and discard an obsolete list', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale],
        g = t.guard;
      await installAuditSession(page, 'manager');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const newer = { ...settings, lateCancelMinutes: null, maxNoShows: 4, version: 2 };
      let writes = 0;
      await page.route(path, (route) => {
        if (route.request().method() !== 'PUT')
          return route.fulfill({ json: writes ? newer : settings });
        if (++writes === 1)
          return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
        expect(route.request().postDataJSON()).toEqual({ ...newer, lateCancelMinutes: 4320 });
        return route.fulfill({ json: { ...newer, lateCancelMinutes: 4320, version: 3 } });
      });
      await page.route(path + '/clients', (route) =>
        writes === 1
          ? route.fulfill({ status: 503, json: {} })
          : route.fulfill({
              json: {
                currency: 'PLN',
                items: writes
                  ? []
                  : [
                      {
                        customerId: 'one',
                        name: 'Jan E072',
                        reasons: ['no_shows'],
                        noShows: 2,
                        noShowAmountGrosze: 0,
                      },
                    ],
              },
            }),
      );
      await page.goto(url());
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(g.open).click();
      const client = page.getByText('Jan E072', { exact: true });
      await expect(client).toBeVisible();
      await button(g.rulesChange).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      for (const label of [
        g.lateOn,
        g.lateMinutes,
        g.noShowsOn,
        g.noShows,
        g.changes,
        g.windowDays,
        g.cancel,
        ...Object.values(g.actions),
      ])
        await expectAuditTextFits(page.getByText(label, { exact: true }));
      const field = (name: string) => page.getByRole('textbox', { name, exact: true });
      const cutoff = field(g.lateMinutes);
      if (locale === 'pl') {
        for (const invalid of ['0', '', '1,5']) {
          await cutoff.fill(invalid);
          await button(g.rulesSave).click();
          await expect(cutoff).toHaveAccessibleDescription('! ' + g.problem.lateMinutes);
        }
        for (const valid of ['1', '72', '60', '4320']) {
          await cutoff.fill(valid);
          await expect(cutoff).toHaveAttribute('aria-invalid', 'false');
        }
        const misses = field(g.noShows);
        for (const invalid of ['0', '99']) {
          await misses.fill(invalid);
          await expect(misses).toHaveAccessibleDescription('! ' + g.problem.noShows);
        }
        await misses.fill('2');
        expect(writes).toBe(0);
      }
      await cutoff.fill('4320');
      await expectAuditTextFits(button(g.rulesSave));
      await button(g.rulesSave).click();
      await expect(button(t.day.refresh)).toBeEnabled();
      await expect.soft(client).toHaveCount(0);
      await expect(field(g.noShows)).toHaveValue('4');
      await expect(cutoff).toHaveValue('4320');
      await button(g.rulesSave).click();
      await expect(page.getByText(g.rulesSaved, { exact: true })).toBeVisible();
      expect(writes).toBe(2);
    });
  });
}

test('a colleague already lifted the automatic restriction', async ({ page }) => {
  const g = DICTIONARIES.pl.guard;
  await installAuditSession(page, 'owner');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.route(path, (route) => route.fulfill({ json: settings }));
  let lifted = false,
    writes = 0;
  const client = {
    customerId: 'one',
    name: 'Jan E072',
    rule: 'salon',
    releasedAt: null,
    reasons: ['no_shows'],
    noShows: 2,
    noShowAmountGrosze: 0,
  };
  await page.route(path + '/clients', (route) =>
    route.fulfill({ json: { currency: 'PLN', items: lifted ? [] : [client] } }),
  );
  await page.route(path + '/clients/one/release', (route) => {
    writes++;
    return route.fulfill({ json: {} });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: DICTIONARIES.pl.navigation.more, exact: true }).click();
  await button(g.open).click();
  await page.getByRole('button', { name: /Jan E072/ }).click();
  lifted = true;
  await button(g.releaseYes).click();
  await expect(page.getByText(g.none, { exact: true })).toBeVisible();
  expect(writes).toBe(0);
});

test('manager scrolls 300 marks and loses the list when the location refuses access', async ({
  page,
}) => {
  const t = DICTIONARIES.pl,
    g = t.guard;
  await installAuditSession(page, 'manager');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.route(path, (route) => route.fulfill({ json: settings }));
  const items = Array.from({ length: 300 }, (_, i) => ({
    customerId: String(i),
    name: 'E072 #' + i,
    rule: 'salon',
    releasedAt: null,
    reasons: ['no_shows'],
    noShows: 2,
    noShowAmountGrosze: 0,
  }));
  let denied = false;
  await page.route(path + '/clients', (route) =>
    denied
      ? route.fulfill({ status: 403, json: {} })
      : route.fulfill({ json: { currency: 'PLN', items } }),
  );
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(g.open).click();
  const first = page.getByText('E072 #0', { exact: true });
  await expect(first).toBeVisible();
  const last = page.getByText('E072 #299', { exact: true });
  await expect
    .poll(
      async () => {
        await first.evaluate((el) => {
          for (let p = el.parentElement; p; p = p.parentElement) {
            if (
              p.scrollHeight > p.clientHeight &&
              ['auto', 'scroll'].includes(getComputedStyle(p).overflowY)
            ) {
              p.scrollTop = p.scrollHeight;
              break;
            }
          }
        });
        // More rows below the last one measured move the end further down: scroll until it shows.
        const box = (await last.count()) ? await last.boundingBox() : null;
        return box !== null && box.y >= 0 && box.y + box.height <= 740;
      },
      { timeout: 15000 },
    )
    .toBe(true);
  await expect(last).toBeInViewport();
  const names = await page.getByText(/^E072 #\d+$/).allTextContents();
  expect(new Set(names).size).toBe(names.length);
  await page.getByRole('button', { name: /E072 #299/ }).click();
  denied = true;
  await button(g.releaseYes).click();
  await expect(button(t.day.refresh)).toBeVisible();
  await expect(page.getByText(/^E072 #/)).toHaveCount(0);
  await expect(button(g.rulesChange)).toHaveCount(0);
});
