import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { freshAddress } from './addresses';
import { expectAuditTextFits, useAuditPreview } from './audit-business';
import { seedBusinessLocale } from './business-locale';
import { waitForEmail } from './mailpit';

const preview = useAuditPreview();
test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 740 },
  isMobile: true,
  hasTouch: true,
});

test('J014: filter salon clients and read a walk-in history at 200% text', async ({
  request,
  page,
}) => {
  const email = 'j014-' + randomUUID() + '@example.com';
  const password = randomUUID();
  await expect(
    await request.post('/v1/auth/register', { data: { name: 'Jan Lis', email, password } }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await expect(await request.post('/v1/auth/verify-email', { data: { token } })).toBeOK();
  const login = await request.post('/v1/auth/login', {
    data: { email, password, clientType: 'mobile' },
  });
  await expect(login).toBeOK();
  const { accessToken, refreshToken } = await login.json();
  const headers = { Authorization: 'Bearer ' + accessToken };
  async function create(path: string, data: object): Promise<string> {
    const response = await request.post(path, { headers, data });
    await expect(response).toBeOK();
    return (await response.json()).id;
  }
  const org =
    '/v1/organizations/' +
    (await create('/v1/organizations', { name: 'Studio J014', country: 'PL' }));
  const salon =
    org +
    '/locations/' +
    (await create(org + '/locations', {
      name: 'Studio J014',
      country: 'PL',
      city: 'Warszawa',
      postalCode: '00-001',
      addressLine: 'Testowa 14',
    }));
  const regular = 'Anna Kot';
  const customerId = await create(org + '/customers', {
    name: regular,
    phone: '+48600100214',
    email: 'anna-j014@example.com',
    tags: ['VIP'],
  });
  const haircut = await create(salon + '/services', {
    name: 'Strzyżenie',
    durationMinutes: 45,
    priceGrosze: 9000,
    bufferMinutes: 0,
  });
  const consultation = await request.post(salon + '/services', {
    headers,
    data: {
      name: 'Konsultacja',
      durationMinutes: 30,
      priceGrosze: 0,
      bufferMinutes: 0,
    },
  });
  await expect(consultation).toBeOK();
  const { id: serviceId, version } = await consultation.json();
  const staffId = await create(salon + '/staff', {
    displayName: 'Marek',
    serviceIds: [haircut, serviceId],
  });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const start = (offset: number) => addDays(today, offset) + 'T10:00:00Z';
  await create(salon + '/appointments', {
    serviceId: haircut,
    staffId,
    customerId,
    start: start(2),
    allowOutsideHours: true,
  });
  const walkIn = 'W'.repeat(100);
  await create(salon + '/appointments', {
    serviceId,
    staffId,
    start: start(-1),
    alreadyHappened: true,
    customer: { name: walkIn, phone: '' },
  });

  // The salon can hide a service with existing visits, but cannot delete it.
  await expect(
    await request.patch(salon + '/services/' + serviceId, {
      headers,
      data: { version, active: false },
    }),
  ).toBeOK();

  await seedBusinessLocale(page);
  await page.addInitScript(
    (refresh) => localStorage.setItem('beauty.business.refreshToken', refresh),
    refreshToken,
  );
  await page.goto(preview());
  const c = DICTIONARIES.pl.clients;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const row = (name: string) => button(c.card + ': ' + name);
  const label = (name: string) => page.getByText(name, { exact: true });
  await page.getByRole('tab', { name: c.open, exact: true }).click();
  const title = page.getByRole('heading', { name: c.title, exact: true });
  const font = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await font();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await font()).toBeCloseTo(before * 2, 1);
  await expect(row(regular)).toBeVisible();
  await expectAuditTextFits(row(walkIn));

  const search = page.getByRole('textbox', { name: c.search });
  await search.fill('nobody');
  await expect(label(c.searchHint)).toBeVisible();
  await search.fill('anna-j014@example.com');
  await expect(row(regular)).toBeVisible();
  await expect(row(walkIn)).toHaveCount(0);
  await search.fill('');
  await expect(row(walkIn)).toBeVisible();

  await page.getByRole('switch', { name: c.overdue }).click();
  await expect(label(c.overdueNone)).toBeVisible();
  await page.getByRole('switch', { name: c.inactiveAll, exact: true }).click();
  await expect(row(regular)).toBeVisible();
  await expect(row(walkIn)).toBeVisible();

  await button(c.filters + ' (0)').click();
  await page.getByRole('radio', { name: 'VIP · 1' }).click();
  await button(c.showResults + ' (1)').click();
  await expect(row(walkIn)).toHaveCount(0);
  await row(regular).click();
  await expect(page.getByRole('heading', { name: regular })).toBeVisible();
  await expect(label(c.upcoming)).toBeVisible();
  await expect(label('Strzyżenie · Marek')).toBeVisible();
  await expect(label(c.status.confirmed)).toBeVisible();
  await expect(label(c.noVisits)).toBeVisible();
  await button(c.back).click();
  await button('VIP ×').click();
  await expect(row(walkIn)).toBeVisible();

  await page.getByRole('switch', { name: c.newcomers + ' · 1' }).click();
  await expect(row(regular)).toHaveCount(0);
  await row(walkIn).click();
  await expectAuditTextFits(page.getByRole('heading', { name: walkIn }));
  await expectAuditTextFits(label(c.history));
  await expectAuditTextFits(label('Konsultacja · Marek'));
  await expect(label(c.status.completed)).toBeVisible();
  await expect(label('Strzyżenie · Marek')).toHaveCount(0);
  await expect(label(c.upcoming)).toHaveCount(0);
  await expect(label(c.noVisits)).toHaveCount(0);
});
