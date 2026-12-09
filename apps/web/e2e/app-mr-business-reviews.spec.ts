import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true });
test('retries the first reviews page once and wraps a long review', async ({ page }) => {
  const app = await serveApp('mobile-business');
  try {
    await installAuditSession(page, 'owner');
    await page.route('**' + auditBase + '/review-settings', (route) =>
      route.fulfill({ json: { enabled: true, requestHours: 24, version: 1 } }),
    );
    let reads = 0;
    const items = Array.from({ length: 20 }, (_, i) => ({
      id: String(i),
      rating: (i % 5) + 1,
      text: i === 0 ? 'Świetnie'.repeat(100) : 'OK',
      reply: i === 0 ? 'Dziękuję' : null,
      staffName: 'Jan',
      customerName: 'Anna',
      serviceName: 'Broda',
      visitStartAt: '2026-12-01T10:00:00Z',
    }));
    await page.route('**' + auditBase + '/reviews', (route) =>
      ++reads === 1
        ? route.abort('connectionreset')
        : route.fulfill({
            json: {
              enabled: true,
              items,
              count: 20,
              average: 3,
              stars: [4, 4, 4, 4, 4],
              staff: [],
              services: [],
              unanswered: 19,
              nextBefore: null,
            },
          }),
    );
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    await openBusinessMenu(page, pl.reviews.open);
    await page.getByRole('button', { name: pl.offline.retry }).evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    const text = page.getByText(items[0]!.text, { exact: true });
    await expect(text).toBeVisible();
    expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(reads).toBe(2);
    const change = page.getByRole('button', { name: pl.reviews.replyChange, exact: true });
    const box = await change.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await change.click();
    const field = page.getByRole('textbox', { name: pl.reviews.replyLabel });
    await expect(field).toHaveValue('Dziękuję');
    await field.fill('Dziękujemy!');
    await page.route('**' + auditBase + '/reviews/0/reply', (route) =>
      route.fulfill({ json: { ...items[0], reply: route.request().postDataJSON().text } }),
    );
    await page.getByRole('button', { name: pl.reviews.replySave }).click();
    await expect(page.getByText('Dziękujemy!', { exact: true })).toBeVisible();
  } finally {
    app.server.close();
  }
});
