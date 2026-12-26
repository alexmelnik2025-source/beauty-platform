import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { waitlistWords } from '../../mobile-business/src/waitlistWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 800 }, isMobile: true, locale: 'ru' });

test('keeps the booked client and count when the client accepts during removal', async ({
  page,
}) => {
  const t = DICTIONARIES.ru;
  const w = t.waitlist;
  const date = '2027-01-15';
  const entry = {
    id: 'anna',
    name: 'Анна',
    date,
    serviceName: 'Стрижка',
    createdAt: date + 'T08:00:00Z',
    status: 'offered',
    offerTime: '15:30',
    offerExpiresAt: date + 'T09:15:00Z',
  };
  await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
  await installAuditSession(page, 'owner');
  const path = '**' + auditBase + '/waitlist';
  await page.route(path + '?*', (route) => route.fulfill({ json: { from: date, items: [entry] } }));
  let removals = 0;
  await page.route(path + '/anna/remove', (route) => {
    removals++;
    return route.fulfill({ json: { ...entry, status: 'booked' } });
  });
  await page.goto(url());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: w.title, exact: true }).click();
  const list = page.getByLabel(w.title, { exact: true });
  const remove = list.getByRole('button', { name: w.remove + ': ' + entry.name });
  await expect(remove).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expectAuditTextFits(remove);
  await remove.click();
  const confirm = list.getByRole('button', { name: w.removeYes, exact: true });
  await expectAuditTextFits(confirm);
  await confirm.evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(list.getByRole('status')).toHaveText(t.clients.bonus.changed);
  await expect(list.getByRole('heading', { level: 2 })).toHaveText(w.title + ' (1)');
  await expect(list.getByText(entry.name, { exact: true })).toBeVisible();
  await expectAuditTextFits(list.getByText(waitlistWords(t).booked, { exact: true }));
  await expect(remove).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  expect(removals).toBe(1);
});
