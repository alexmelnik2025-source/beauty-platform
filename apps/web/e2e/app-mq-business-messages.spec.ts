import { expect, test } from '@playwright/test';
import { openMessageRow } from './message-row';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, scaleAuditText } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('retries the same notification settings and retries an offline inbox', async ({ page }) => {
  const app = await serveApp('mobile-business');
  try {
    await installAuditSession(page, 'owner');
    const writes: unknown[] = [];
    await page.route('**' + auditBase, (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      const body = route.request().postDataJSON();
      writes.push(body);
      return writes.length === 1 ? route.abort() : route.fulfill({ json: { ...body, version: 2 } });
    });
    let reads = 0;
    await page.route('**/v1/me/notifications?limit=100', (route) => {
      reads++;
      if (reads === 1) return route.abort();
      return route.fulfill({ json: [] });
    });
    await page.goto(app.url);
    const m = pl.messages;
    await openBusinessMenu(page, m.open);
    const enabled = page.getByRole('switch', { name: m.winback, exact: true });
    const text = page.getByRole('textbox', { name: m.winbackText });
    const save = page.getByRole('button', { name: m.save, exact: true });
    await scaleAuditText(page, page.getByRole('heading', { name: m.title, exact: true }));
    const rebook = page.getByRole('switch', { name: m.rebookOn });
    await openMessageRow(page, m.rebook);
    await page.getByRole('button', { name: m.other, exact: true }).click();
    await page.getByRole('textbox', { name: m.rebookDays }).fill('30');
    await page.getByRole('switch', { name: m.rebookText }).check();
    await save.click();
    await expect(page.getByRole('textbox', { name: m.rebookText })).toHaveAccessibleDescription(
      '! ' + pl.salon.missing.replace('{list}', m.rebook),
    );
    await page.getByRole('button', { name: pl.visit.close, exact: true }).click();
    await expect(rebook).not.toBeChecked();
    await enabled.click();
    const template = 'Ż'.repeat(500);
    await text.fill(template + '!');
    await save.click();
    await expect(text).toHaveAccessibleDescription('! ' + m.badText);
    expect(writes).toEqual([]);
    await text.fill(template);
    await expect
      .poll(() => text.evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
      .toBe(true);
    await save.click();
    await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
      pl.offline.title,
    );
    await expect(enabled).not.toBeChecked();
    await expect(text).toHaveValue(template);
    await save.click();
    await expect(page.getByRole('status')).toHaveText(m.saved);
    await expect(enabled).toBeChecked();
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    await page.getByRole('button', { name: m.back, exact: true }).click();
    await openBusinessMenu(page, pl.notifications.open);
    await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
      pl.offline.title,
    );
    await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
    await expect(page.getByText(pl.notifications.empty)).toBeVisible();
    await expect.poll(() => reads).toBe(2);
  } finally {
    app.server.close();
  }
});
