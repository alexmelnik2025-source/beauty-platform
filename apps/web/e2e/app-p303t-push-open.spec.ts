import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 480 }, isMobile: true, locale: 'pl-PL' });

test('booking link announces loading and keeps retry reachable at 200% text', async ({ page }) => {
  const app = await serveApp('mobile-client');
  let disconnect!: () => void;
  const pending = new Promise<void>((resolve) => {
    disconnect = resolve;
  });
  try {
    let calls = 0;
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    await page.route('**/v1/public/locations/p303t', async (r) => {
      if (++calls === 1) {
        await pending;
        return r.abort();
      }
      return r.fulfill({ status: 404, json: {} });
    });
    await page.goto(
      app.url + '/pl/b/p303t?step=service&staff=850e4ebb-60f6-4953-94d2-96df44186aa7',
    );
    const progress = page.getByRole('progressbar', { name: t.loading });
    await expect(progress).toBeVisible();
    await expect(progress).toHaveAttribute('aria-busy', 'true');
    const heading = page.getByRole('heading', { name: t.book.title });
    const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const original = await fontSize();
    await page.evaluate(() => {
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const property of ['font-size', 'line-height']) {
            const size = rule.style.getPropertyValue(property);
            if (size.endsWith('px')) rule.style.setProperty(property, parseFloat(size) * 2 + 'px');
          }
        }
    });
    expect(await fontSize()).toBeCloseTo(original * 2);
    await expectFits(heading);
    disconnect();
    const alert = page.getByRole('alert');
    await expect(alert).toHaveText(t.error.network);
    await expectFits(alert);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const retry = button(t.retry);
    for (const target of [button(t.book.back), retry]) {
      await expectFits(target);
      const box = await target.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }
    await retry.click();
    await expect(alert).toHaveText(t.error.notFound);
    expect(calls).toBe(2);
  } finally {
    disconnect();
    app.server.close();
  }
});
