import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { analysis } from './my-analysis-fixture';

const preview = useAuditPreview();
const t = DICTIONARIES.pl;
const w = t.analysis;
const path = '**' + auditBase + '/my-analysis';
test.use({ locale: 'pl-PL', isMobile: true, viewport: { width: 320, height: 740 } });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-27T12:00:00Z'));
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
});

test('retry after disconnect uses the available six-month result', async ({ page }) => {
  let reads = 0;
  await page.route(path, (route) =>
    ++reads === 1
      ? route.abort('failed')
      : route.fulfill({ json: { ...analysis, returning: analysis.returning.slice(1) } }),
  );
  await page.goto(preview());
  await openBusinessMenu(page, w.open);
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: t.retry, exact: true }).evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  const six = page.getByRole('radio', { name: w.within.six });
  await expect(six).toBeVisible();
  expect(reads).toBe(2);
  expect(await six.isChecked()).toBe(true);
  await expect(page.getByText('82%', { exact: true })).toBeVisible();
});

test('no periods leaves a message without an empty radio group', async ({ page }) => {
  await page.route(path, (route) => route.fulfill({ json: { ...analysis, returning: [] } }));
  await page.goto(preview());
  await openBusinessMenu(page, w.open);
  await expect(page.getByText(w.fewData)).toBeVisible();
  expect(await page.getByRole('radiogroup', { name: w.returning }).count()).toBe(0);
});

test('large earnings keep a readable amount at 200% and 320px', async ({ page }) => {
  const current = { ...analysis.current, servicesGrosze: 99927999, totalGrosze: 99999999 };
  await page.route(path, (route) => route.fulfill({ json: { ...analysis, current } }));
  await page.goto(preview());
  await openBusinessMenu(page, w.open);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const total = page.getByText(/^999\s\u200b?999,99/).first();
  await expectAuditTextFits(total);
  await expect(total).toHaveAttribute('aria-label', /^999\s999,99\szł$/);
  for (const radio of await page.getByRole('radio').all()) {
    await expectAuditTextFits(radio);
    const box = await radio.boundingBox();
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  }
});
