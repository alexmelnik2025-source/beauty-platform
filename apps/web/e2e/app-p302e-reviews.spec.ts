import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

test('a failed removal does not mark the existing reply invalid when editing', async ({ page }) => {
  const r = pl.reviews;
  const review = {
    id: 'a',
    customerName: 'Anna',
    staffName: 'Jan',
    serviceName: 'Broda',
    visitStartAt: '2026-12-01T10:00:00Z',
    rating: 5,
    text: 'Super',
    updatedAt: '2026-12-01T11:00:00Z',
    reply: 'Dziękuję!',
    repliedAt: '2026-12-02T10:00:00Z',
  };
  await installAuditSession(page, 'owner');
  await page.route('**' + auditBase + '/reviews', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        count: 1,
        average: 5,
        stars: [0, 0, 0, 0, 1],
        staff: [],
        services: [],
        unanswered: 0,
        items: [review],
        nextBefore: null,
      },
    }),
  );
  const writes: string[] = [];
  await page.route('**' + auditBase + '/reviews/a/reply*', (route) => {
    writes.push(route.request().method());
    return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } });
  });
  await page.goto(url());
  await openBusinessMenu(page, r.open);
  const heading = page.getByRole('heading', { name: r.title, exact: true });
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const initial = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(initial * 2, 1);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const remove = button(r.replyRemove);
  await remove.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(page.getByRole('alert')).toBeVisible();
  expect(writes).toEqual(['DELETE']);
  await button(r.replyChange).click();
  const field = page.getByRole('textbox', { name: r.replyLabel });
  await expect(field).toHaveValue(review.reply);
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await expect(field).not.toHaveAttribute('aria-describedby', /.+/);
  await field.fill('   ');
  const save = button(r.replySave);
  await save.click();
  await expect(field).toHaveAccessibleDescription('! ' + r.replyRequired);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(writes).toEqual(['DELETE']);
  await expectAuditTextFits(save);
  await expectAuditTextFits(page.getByRole('alert'));
  const box = await save.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
});
