import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.pl;
const b = t.blocks;
test.use({ locale: 'pl', isMobile: true, viewport: { width: 320, height: 844 } });

for (const scenario of ['single', 'changed end', 'eight-week series']) {
  const weekly = scenario === 'eight-week series';
  test(`stale calendar after a lost block response (${scenario})`, async ({ page }) => {
    await installAuditSession(page, 'owner');
    await page.clock.setFixedTime(new Date('2027-03-22T08:00:00Z'));
    const path = '**' + auditBase + '/time-blocks';
    const keys: (string | undefined)[] = [];
    const saved = new Set<string>();
    let blocks = 0;
    await page.route(path + '?*', (route) => route.fulfill({ json: [] }));
    await page.route(path + (weekly ? '/series' : ''), (route) => {
      const key = route.request().headers()['idempotency-key'];
      keys.push(key);
      const data = route.request().postDataJSON();
      if (keys.length === 2 && weekly)
        return route.fulfill({ status: 409, json: { error: { code: 'REQUEST_IN_PROGRESS' } } });
      if (!key || !saved.has(key)) blocks += data.weeks ?? 1;
      if (key) saved.add(key);
      if (keys.length === 1) return route.abort();
      return route.fulfill({
        json: weekly ? { items: Array(8).fill(data), skippedDates: [] } : data,
      });
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto(url());
    await button(t.day.actions).click();
    await button(b.add).click();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    if (weekly) await button(b.repeat).click();
    await page.getByRole('textbox', { name: b.reason }).fill('Lunch');
    const save = button(b.save);
    await save.click();
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    if (scenario === 'changed end') await button(b.to + ': ' + b.later).click();
    await save.click();
    if (weekly) {
      await expect(page.getByText(t.error.generic, { exact: true })).toBeVisible();
      await save.click();
    }
    await expect(save).toHaveCount(0);
    expect(blocks).toBe(weekly ? 8 : scenario === 'changed end' ? 2 : 1);
    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
    if (weekly) expect(keys).toEqual([keys[0], keys[0], keys[0]]);
    else if (scenario === 'single') expect(keys).toEqual([keys[0], keys[0]]);
    else expect(keys[1]).not.toBe(keys[0]);
  });
}
