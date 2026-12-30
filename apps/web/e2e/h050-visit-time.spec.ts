import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

test.use({
  viewport: { width: 320, height: 800 },
  isMobile: true,
  timezoneId: 'America/Los_Angeles',
});

function lastSunday(year: number, month: number) {
  const day = new Date(Date.UTC(year, month, 0));
  day.setUTCDate(day.getUTCDate() - day.getUTCDay());
  return day.toISOString().slice(0, 10);
}

test('Warsaw visits keep salon time on a Californian phone and exact instants in its calendar', async ({
  request,
  page,
}) => {
  const run = randomUUID();
  const credentials = { email: `owner-${run}@example.com`, password: randomUUID() };
  const headers = freshAddress();
  async function post<T>(path: string, data: object): Promise<T> {
    const response = await request.post(path, { headers, data });
    await expect(response).toBeOK();
    return response.json();
  }

  await post('/v1/auth/register', { ...credentials, name: 'Anna Nowak' });
  const mail = await waitForEmail(credentials.email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await post('/v1/auth/verify-email', { token: decodeURIComponent(token) });
  const login = await post<{ accessToken: string }>('/v1/auth/login', {
    ...credentials,
    clientType: 'mobile',
  });
  headers.Authorization = `Bearer ${login.accessToken}`;
  const org = await post<{ id: string }>('/v1/organizations', {
    name: 'Studio H050',
    country: 'PL',
  });
  const locations = `/v1/organizations/${org.id}/locations`;
  const salon = await post<{ id: string }>(locations, {
    name: `Studio H050 ${run}`,
    country: 'PL',
    addressLine: 'Długa 1',
    city: 'Warszawa',
    postalCode: '00-001',
  });
  const base = `${locations}/${salon.id}`;
  const service = await post<{ id: string }>(`${base}/services`, {
    name: 'Strzyżenie',
    durationMinutes: 60,
    priceGrosze: 8000,
  });
  const staff = await post<{ id: string }>(`${base}/staff`, {
    displayName: 'Ola',
    serviceIds: [service.id],
  });

  const year = new Date().getUTCFullYear() + 1;
  const spring = lastSunday(year, 3);
  const autumn = lastSunday(year, 10);
  // Warsaw changes offset at 01:00 UTC. Both autumn starts read 02:30, one real hour apart.
  const cases = [
    { name: 'spring jump', date: spring, utc: '00:30', time: '01:30' },
    { name: 'after spring jump', date: spring, utc: '01:30', time: '03:30' },
    { name: 'first autumn hour', date: autumn, utc: '00:30', time: '02:30' },
    { name: 'second autumn hour', date: autumn, utc: '01:30', time: '02:30' },
    { name: 'midnight into February', date: `${year}-01-31`, utc: '22:30', time: '23:30' },
  ];
  await page.setExtraHTTPHeaders(freshAddress());
  for (const [index, item] of cases.entries()) {
    await test.step(item.name, async () => {
      const email = `client-${index}-${run}@example.com`;
      const start = `${item.date}T${item.utc}:00.000Z`;
      const end = new Date(Date.parse(start) + 60 * 60_000).toISOString();
      const visit = await post<{ date: string; time: string; start: string; end: string }>(
        `${base}/appointments`,
        {
          staffId: staff.id,
          serviceId: service.id,
          start,
          allowOutsideHours: true,
          customer: { name: 'Jan Lis', phone: `+4860050000${index}`, email },
        },
      );
      expect(visit).toMatchObject({ date: item.date, time: item.time, start, end });

      const confirmation = await waitForEmail(email, /Wizyta potwierdzona/);
      const link = /\/pl\/m\/[\w-]+/.exec(confirmation.text)![0];
      await page.goto(link);
      await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
      const day = new Intl.DateTimeFormat('pl-PL', {
        timeZone: 'UTC',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      }).format(new Date(item.date));
      await expect(page.getByText(`${item.time} · ${day}`, { exact: true })).toBeVisible();

      const download = page.waitForEvent('download');
      await page.locator('a[href$="/calendar.ics"]').click();
      const lines = (await readFile(await (await download).path(), 'utf8')).split(/\r?\n/);
      const stamp = (iso: string) => iso.replace(/[-:]/g, '').replace('.000Z', 'Z');
      expect(lines).toContain(`DTSTART:${stamp(start)}`);
      expect(lines).toContain(`DTEND:${stamp(end)}`);
    });
  }
});
