import { expect, test } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
test.use({ viewport: { width: 320, height: 800 }, locale: 'pl-PL', isMobile: true });

test('the owner links the other branch, sees old overlaps and unlinks the calendars', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  for (const path of ['members', 'invitations']) {
    await page.route('**/v1/organizations/org/' + path, (r) => r.fulfill({ json: [] }));
  }
  const peer = { id: 'other', locationName: 'Studio Północ', displayName: 'Anna Kowalska' };
  const changes: unknown[] = [];
  await page.route('**' + auditBase + '/staff/staff/calendar-link', (r) => {
    const change = r.request().postDataJSON();
    if (change) changes.push(change);
    return r.fulfill({
      json: {
        choices: change?.linked ? [] : [peer],
        linked: change?.linked ? peer : null,
        timezone: 'Europe/Warsaw',
        overlaps: change?.linked ? [{ start: '2027-01-08 10:00', end: '2027-01-08 10:30' }] : [],
      },
    });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(url());
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 150% !important }' });
  await openBusinessMenu(page, 'Zespół i grafik');
  await button('Anna').click();
  await button('Pracuje też w:').click();
  await button('Studio Północ · Anna Kowalska').click();
  await button('Połącz kalendarze').click();
  await expect(page.getByText('2027-01-08 10:00 – 2027-01-08 10:30')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await button('Rozłącz kalendarze').click();
  await expect(button('Pracuje też w:')).toBeVisible();
  expect(changes).toEqual([
    { otherStaffId: 'other', linked: true },
    { otherStaffId: 'other', linked: false },
  ]);
});
