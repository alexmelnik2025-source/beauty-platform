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
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('reopening reviews after a lost reply confirmation does not publish twice', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const r = pl.reviews;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const review = {
    id: 'a',
    rating: 5,
    text: 'Super',
    staffName: 'Jan',
    customerName: 'Anna',
    serviceName: 'Broda',
    visitStartAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T12:00:00Z',
    repliedAt: null as string | null,
    reply: null as string | null,
  };
  const base = '**' + auditBase + '/reviews';
  await page.route(base, (route) =>
    route.fulfill({
      json: {
        enabled: true,
        items: [review],
        count: 1,
        average: 5,
        stars: [0, 0, 0, 0, 1],
        staff: [],
        services: [],
        unanswered: review.reply ? 0 : 1,
        nextBefore: null,
      },
    }),
  );
  let writes = 0;
  await page.route(base + '/a/reply', (route) => {
    review.repliedAt = '2026-12-01T13:00:00Z';
    review.reply = route.request().postDataJSON().text;
    return ++writes === 1 ? route.abort('connectionreset') : route.fulfill({ json: review });
  });
  await page.goto(url());
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await openBusinessMenu(page, r.open);
  await button(r.reply).click();
  const field = page.getByRole('textbox', { name: r.replyLabel });
  await field.fill('Dziękujemy!');
  await button(r.replySave).click();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await button(r.back).click();
  await openBusinessMenu(page, r.open);
  await expect(field).toHaveValue('Dziękujemy!');
  await expectAuditTextFits(button(r.replySave));
  await button(r.replySave).click();
  await expect(field).toBeHidden();
  await expect(page.getByText('Dziękujemy!', { exact: true })).toBeVisible();
  expect(writes).toBe(1);
});
