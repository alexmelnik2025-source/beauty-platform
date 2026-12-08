import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { expectAuditTextFits, installAuditSession, scaleAuditText } from './audit-business';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  locale: 'pl-PL',
  timezoneId: 'America/Los_Angeles',
});
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

test('retry repeats the failed inbox operation and keeps read receipts on a stale page', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const serviceName = 'Strzyżenie długich włosów z konsultacją i modelowaniem';
  const notice = {
    id: 'one',
    organizationId: 'org',
    type: 'appointment.cancelled',
    appointmentId: 'visit',
    read: false,
    createdAt: '2026-03-28T14:00:00Z',
    data: {
      locationId: 'loc',
      by: 'client',
      serviceName,
      customerName: 'Alicja',
      staffName: 'Maria',
      start: '2026-03-28T23:15:00Z',
      date: '2026-03-29',
      time: '00:15',
    },
  };
  const second = {
    ...notice,
    id: 'two',
    appointmentId: 'other',
    type: 'appointment.booked',
    data: { ...notice.data, start: '2026-10-25T01:15:00Z', date: '2026-10-25', time: '02:15' },
  };
  let reads = 0;
  await page.route('**/v1/me/notifications?limit=100', (route) => {
    reads++;
    if (reads === 1 || reads === 3) return route.abort();
    return route.fulfill({ json: [second, notice] });
  });
  const writes: unknown[] = [];
  await page.route('**/v1/me/notifications/read', (route) => {
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) return route.abort();
    return route.fulfill({ json: { updated: 1 } });
  });
  let visits = 0;
  await page.route('**/appointments/other', (route) => {
    visits++;
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(app.url);
  const bell = page.getByRole('button', { name: /^Powiadomienia/ });
  await bell.click();
  const refresh = page.getByRole('button', { name: t.day.refresh });
  const retry = page.getByRole('button', { name: 'Spróbuj ponownie' });
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(t.offline.title);
  await expect(page.getByText(t.notifications.empty)).toHaveCount(0);
  await page.getByTestId('offline-banner').getByRole('button', { name: t.offline.retry }).click();
  await scaleAuditText(page, page.getByRole('heading', { name: t.notifications.title }));
  await expect(page.getByText('niedziela, 29 marca, 00:15')).toBeVisible();
  await expect(page.getByText('niedziela, 25 października, 02:15')).toBeVisible();
  await expectAuditTextFits(page.getByText('Alicja · ' + serviceName + ' · Maria').first());
  await page.getByRole('button', { name: /Nowe: .*00:15/ }).click();
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(retry).toHaveCount(0);
  expect(writes).toEqual([{ ids: ['one'] }, { ids: ['one'] }]);
  await refresh.click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(t.offline.title);
  const back = page.getByRole('button', { name: t.notifications.back });
  await back.click();
  await bell.click();
  const cancelled = page.getByRole('listitem', { name: /00:15/ });
  await expect(cancelled).toBeVisible();
  expect(reads).toBe(3);
  await refresh.click();
  await expect.poll(() => reads).toBe(4);
  await expect(cancelled).toBeVisible();
  await page.getByRole('button', { name: /Nowe: .*02:15/ }).dblclick();
  await expect.poll(() => visits).toBe(1);
  await back.click();
  await expect(page.getByRole('button', { name: t.notifications.readAll })).toHaveCount(0);
  expect(writes).toEqual([{ ids: ['one'] }, { ids: ['one'] }, { ids: ['two'] }]);
});

test('wrong and expired codes give focus back to the field, and a network retry keeps the code', async ({
  page,
}) => {
  await page.route('**/v1/auth/code', (route) => route.fulfill({ json: { channel: 'email' } }));
  let attempts = 0;
  await page.route('**/v1/auth/code/verify', (route) => {
    attempts++;
    if (attempts === 2) return route.abort();
    return route.fulfill({
      status: attempts === 1 ? 400 : 410,
      json: { error: { code: attempts === 1 ? 'INVALID_CODE' : 'CODE_EXPIRED' } },
    });
  });
  await page.goto(app.url);
  await scaleAuditText(page, page.getByRole('heading', { name: t.signIn.title }));
  const contact = page.getByLabel(t.signIn.contact);
  await contact.fill('fn@example.com');
  await page.getByRole('button', { name: t.signIn.sendCode }).click();
  const code = page.getByLabel(t.signIn.code, { exact: true });
  const confirm = page.getByRole('button', { name: t.signIn.confirm });
  for (const control of [code, confirm]) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await code.fill('001234');
  await confirm.click();
  await expect(code).toBeFocused();
  await expect(code).toHaveAccessibleDescription('! ' + t.signIn.badCode);
  await code.fill('001235');
  await confirm.click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
    t.offline.title,
  );
  await expect(code).toHaveValue('001235');
  await confirm.click();
  await expect(code).toBeFocused();
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expectAuditTextFits(page.getByRole('alert'));
  await page.getByRole('button', { name: t.signIn.sendCode }).click();
  await expect(code).toHaveValue('');
  await expect(code).toBeFocused();
  expect(attempts).toBe(3);
});
