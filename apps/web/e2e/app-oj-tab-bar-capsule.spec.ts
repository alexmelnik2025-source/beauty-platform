import { expect, test, type Locator } from '@playwright/test';
import { installAuditSession, openAuditSalon } from './audit-business';
import { serveApp } from './mobile-app';

test.use({ isMobile: true, hasTouch: true, locale: 'pl-PL' });
async function aboveBar(control: Locator, bar: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  const box = await control.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);
}
for (const app of ['mobile-client', 'mobile-business'] as const) {
  test.describe(app, () => {
    let preview: Awaited<ReturnType<typeof serveApp>>;
    test.beforeAll(async () => {
      preview = await serveApp(app);
    });
    test.afterAll(() => preview?.server.close());
    for (const width of [320, 390]) {
      test('Polish tabs with large text at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 640 });
        await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' });
        const salon = app === 'mobile-business';
        if (salon) {
          await installAuditSession(page, width === 320 ? 'staff' : 'owner', { frontDesk: true });
          await openAuditSalon(page, preview.url);
        } else {
          // Keep the bottommost Home action present regardless of salon opening hours.
          await page.route('**/v1/public/locations?*', (route) =>
            route.fulfill({
              json: {
                items: [
                  {
                    slug: 'studio',
                    name: 'Studio',
                    city: 'Warszawa',
                    addressLine: 'Polna 2',
                    languages: ['pl'],
                    todayHours: [],
                    rating: 5,
                    reviewCount: 1,
                    currency: 'PLN',
                  },
                ],
                total: 1,
                page: 1,
                pageCount: 1,
                openNowCount: 1,
                languageCounts: { pl: 1 },
                specialtyCounts: {},
              },
            }),
          );
          await page.goto(preview.url);
        }
        const first = page.getByRole('tab', { name: salon ? 'Kalendarz' : 'Główna', exact: true });
        const bar = page.getByRole('tablist').filter({ has: first });
        await expect(first).toHaveAttribute('aria-selected', 'true');
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        const label = first.getByText(salon ? 'Kalendarz' : 'Główna', { exact: true });
        expect(await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(
          14.3,
          1,
        );
        const capsule = bar.locator('..');
        await expect(capsule).toHaveCSS('border-radius', '32px');
        await expect(capsule).toHaveCSS('border-bottom-color', 'rgb(226, 226, 226)');
        await expect(capsule).toHaveCSS('background-color', 'rgb(255, 255, 255)');
        const bounds = (await capsule.boundingBox())!;
        expect(bounds.x).toBeCloseTo(12);
        expect(width - bounds.x - bounds.width).toBeCloseTo(12);
        expect(640 - bounds.y - bounds.height).toBeCloseTo(8);
        await expect(bar).toBeInViewport({ ratio: 1 });
        if (salon && width === 320)
          await expect(bar.getByRole('tab', { name: 'Zamówienia', exact: true })).toBeVisible();
        const clipped = await bar.getByRole('tab').evaluateAll((tabs) =>
          tabs
            .filter((tab) => {
              const label = document.createRange();
              label.selectNodeContents(tab.lastElementChild!);
              const text = label.getBoundingClientRect();
              const box = tab.getBoundingClientRect();
              return text.left < box.left - 1 || text.right > box.right + 1;
            })
            .map((tab) => tab.getAttribute('aria-label')),
        );
        expect(clipped).toEqual([]);
        // The last control on Główna stays above the floating bar.
        await aboveBar(
          page.getByRole('button', {
            name: salon ? 'Działania kalendarza' : 'Otwarte teraz (1)',
            exact: true,
          }),
          bar,
        );
        const last = bar.getByRole('tab').last();
        await last.click();
        await expect(last).toHaveAttribute('aria-selected', 'true');
        await expect(last.getByText(salon ? 'Więcej' : 'Profil', { exact: true })).toHaveCSS(
          'color',
          'rgb(47, 85, 212)',
        );
        // The language row moved from the start screen to Profil (four tabs, QY).
        await aboveBar(
          page.getByRole('button', { name: salon ? 'Wyloguj się' : 'Język', exact: true }),
          bar,
        );
        const from = await last.boundingBox(),
          to = await first.boundingBox();
        const touch = await page.context().newCDPSession(page);
        const start = from!.x + from!.width / 2;
        const end = to!.x + to!.width / 2;
        const y = from!.y + 20;
        await touch.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: start, y }],
        });
        for (let i = 1; i <= 8; i++) {
          await touch.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x: start + ((end - start) * i) / 8, y }],
          });
        }
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await touch.detach();
        await expect(first).toHaveAttribute('aria-selected', 'true');
      });
    }
  });
}
