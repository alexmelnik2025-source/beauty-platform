import { profileWords } from '../../mobile-client/src/screens/profile/words';
import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES, LOCALES, fill } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { closeWallet, openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function fits(item: Locator, minimum = 0) {
  await expect(item).toBeVisible();
  expect(
    await item.evaluate((el, min) => {
      const box = el.getBoundingClientRect();
      return (
        box.width >= min &&
        box.height >= min &&
        box.left >= -1 &&
        box.right <= innerWidth + 1 &&
        el.scrollWidth <= el.clientWidth + 1 &&
        el.scrollHeight <= el.clientHeight + 1
      );
    }, minimum),
    item.toString(),
  ).toBe(true);
}

for (const locale of LOCALES) {
  const t = DICTIONARIES[locale];
  for (const width of [320, 390]) {
    test.describe(`TI · ${locale} · ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 740 }, isMobile: true });
      test('profile, tiers, preference retry and guest access at 130%', async ({ page }) => {
        const name = 'Aleksandra Kowalska-Wiśniewska';
        const person = { email: 'aleksandra@example.test', locale, receiveVisitSummary: true };
        const tierName = 'Premium Platinum International Club';
        const salons = ['Studio Warszawa Mokotów', 'Studio Kraków', 'Studio Gdańsk'];
        const items = salons.map((name, i) => ({
          organization: { id: String(i), name },
          enabled: true,
          balance: 12,
          currency: 'PLN',
          coupons: [],
          history: [],
          bonuses: [],
          tier:
            i === 2
              ? null
              : {
                  basis: 'visits',
                  current: { name: tierName, discountPercent: 5 },
                  next: i === 0 ? null : { name: 'Gold', threshold: 6, missing: 2 },
                },
        }));
        const writes: unknown[] = [];
        let loads = 0;
        await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ti'));
        await page.route('**/v1/**', (route) => {
          const request = route.request();
          const path = new URL(request.url()).pathname;
          if (path === '/v1/client/me') {
            if (request.method() === 'PATCH') {
              writes.push(request.postDataJSON());
              if (writes.length === 1) return route.abort();
              person.receiveVisitSummary = false;
            }
            return route.fulfill({ json: person });
          }
          if (path === '/v1/client/me/contact') return route.fulfill({ json: { name } });
          if (path === '/v1/client/loyalty')
            return route.fulfill({ json: { items: ++loads === 1 ? items : [] } });
          return route.fulfill({ json: { items: [], total: 0 } });
        });
        await page.goto(app.url);
        await openClientTab(page, 'profile');
        const panel = page.getByRole('tabpanel');
        const button = (name: string) => panel.getByRole('button', { name, exact: true });
        const bonuses = panel.getByRole('tab', { name: t.bonuses.tab });
        const favorites = panel.getByRole('tab', { name: t.favorites.tab });
        await enlargeText(panel.getByText(name), width);
        for (const label of [name, 'AK', person.email])
          await fits(panel.getByText(label, { exact: true }));
        for (const control of [
          bonuses,
          favorites,
          button(t.discovery.settings),
          button(t.visits.signOut),
          button(t.language),
        ])
          await fits(control, 44);
        await bonuses.click();
        for (const [i, salon] of salons.entries()) {
          const region = panel.getByRole('region', { name: salon });
          const heading = region.getByRole('heading', { name: salon });
          await fits(heading);
          const badge = region.getByLabel(fill(t.bonuses.tier, { name: tierName }), {
            exact: true,
          });
          if (i === 2) {
            await expect(badge).toHaveCount(0);
            continue;
          }
          // An outline on the salon's own colour; the last tier has a star.
          await expect(badge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
          await expect(badge).toHaveText(i === 0 ? '★ ' + tierName : tierName);
          await expect(badge).toHaveCSS('text-overflow', 'ellipsis');
          expect(await badge.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
          expect(
            await heading.evaluate((el) => el.getBoundingClientRect().right),
          ).toBeLessThanOrEqual(await badge.evaluate((el) => el.getBoundingClientRect().left));
        }
        await closeWallet(page, locale);
        await favorites.click();
        await fits(panel.getByText(t.favorites.empty));
        await fits(button(t.catalog.title), 44);
        await button(t.catalog.title).click();
        await expect(page.getByRole('heading', { name: t.catalog.title })).toBeVisible();
        await page.reload();
        await openClientTab(page, 'profile');
        await enlargeText(panel.getByText(name), width);
        await bonuses.click();
        await fits(panel.getByText(t.bonuses.empty));
        await fits(button(t.catalog.title), 44);
        await closeWallet(page, locale);
        await button(t.discovery.settings).click();
        const label = profileWords[locale].summary;
        const toggle = panel.getByRole('switch', { name: label });
        await fits(panel.getByText(label));
        await fits(toggle, 44);
        await expect(toggle).toBeChecked();
        await toggle.click();
        const error = panel.getByRole('alert');
        await expect(error).toHaveText(t.error.network);
        await expect(toggle).toBeChecked();
        const retry = button(`${t.retry}: ${label}`);
        await fits(retry, 44);
        await retry.click();
        await expect(toggle).toBeEnabled();
        await expect(toggle).not.toBeChecked();
        await expect(error).toHaveCount(0);
        expect(writes).toEqual([{ receiveVisitSummary: false }, { receiveVisitSummary: false }]);
        await button(t.visits.signOut).click();
        await fits(panel.getByText(t.discovery.emailCode));
        await expect(bonuses).toHaveCount(0);
        await fits(button(t.language), 44);
        await button(t.language).click();
        for (const l of LOCALES)
          await fits(button(l === 'uk' ? 'UA · ' + LANGUAGE_NAMES[l] : LANGUAGE_NAMES[l]), 44);
        const other = locale === 'pl' ? 'ru' : 'pl';
        await button(LANGUAGE_NAMES[other]).click();
        await expect(panel.getByText(DICTIONARIES[other].discovery.emailCode)).toBeVisible();
      });
    });
  }
}
