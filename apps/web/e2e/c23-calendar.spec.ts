import { test, expect, type Page, type Route } from '@playwright/test';

const day = '2027-03-28';
const salon = {
  id: 'loc',
  name: 'Studio',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  slotStepMinutes: 15,
};
function calendar(date: string, count = 1, version = 1) {
  const staff = Array.from({ length: count }, (_, i) => ({
    id: String(i),
    displayName: 'Anna ' + date,
    days: [{ date, intervals: [{ start: '01:00', end: '06:00' }] }],
  }));
  return {
    location: salon,
    staff,
    timeOff: [],
    blocks: [],
    appointments: [
      {
        id: 'visit',
        version,
        date,
        time: '01:00',
        start: date + 'T00:00:00.000Z',
        end: date + 'T00:45:00.000Z',
        blockedUntil: date + 'T00:45:00.000Z',
        durationMinutes: 45,
        status: 'confirmed',
        staff: staff[0],
        service: { id: 'cut', name: 'Cut' },
        customer: { name: 'Eva ' + version },
      },
    ],
  };
}
async function open(page: Page, count = 1) {
  const me = { role: 'owner', permissions: {}, access: 'full' };
  await page.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    const responses: Record<string, unknown> = {
      refresh: { accessToken: 'test' },
      me: {
        user: { id: 'u', name: 'Owner', emailVerified: true },
        organizations: [{ id: 'org', name: 'Studio', role: 'owner' }],
      },
      permissions: { me },
      locations: [salon],
      loc: salon,
      calendar: calendar(url.searchParams.get('from') ?? day, count),
    };
    return route.fulfill({ json: responses[url.pathname.split('/').pop()!] ?? [] });
  });
  await page.goto('/pl/app/calendar?date=' + day);
  await expect(page.locator('button.event')).toBeVisible();
}
async function drag(page: Page, minutes: number) {
  const visit = page.locator('button.event');
  await visit.hover();
  const box = (await visit.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + 12;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + (minutes * 80) / 60, { steps: 5 });
  await page.mouse.up();
}
test.use({ timezoneId: 'America/New_York' });
test('late day response cannot replace the selected day', async ({ page }) => {
  await open(page);
  const held = new Promise<Route>((resolve) => {
    void page.route('**/calendar?from=2027-03-29*', (route) => resolve(route));
  });
  const next = page.getByLabel('Następny dzień');
  await next.click();
  const old = await held;
  await next.click();
  await expect(page.locator('.staff-head')).toContainText('2027-03-30');
  const done = page.waitForEvent('requestfinished', (r) => r === old.request());
  await old.fulfill({ json: calendar('2027-03-29') });
  await done;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(page.locator('.staff-head')).toContainText('2027-03-30');
});
test('spring gap never silently moves 02:00 to 03:00', async ({ page }) => {
  await open(page);
  const starts: string[] = [];
  await page.route('**/reschedule', (r) => {
    starts.push(r.request().postDataJSON().start);
    return r.fulfill({ json: { version: 2 } });
  });
  await drag(page, 60);
  await expect(page.getByTestId('drop-note')).toBeVisible();
  expect(starts).toEqual([]);
  await drag(page, 120);
  await expect.poll(() => starts).toEqual(['2027-03-28T01:00:00.000Z']);
});
for (const action of ['resize', 'move']) {
  test(action + ' retries a lost reply with the same key', async ({ page }) => {
    await open(page);
    const keys: string[] = [];
    if (action === 'resize') {
      // The slider stays visible but ignores input until the calendar refresh finishes.
      // Mark the rendered refresh without changing the visit version or resize payload.
      await page.route('**/calendar?from=' + day + '*', async (r) => {
        const data = calendar(day);
        data.staff[0]!.displayName = 'Anna #' + keys.length;
        await r.fulfill({ json: data });
      });
    }
    await page.route('**/reschedule', (r) => {
      keys.push(r.request().headers()['idempotency-key']!);
      return r.abort();
    });
    for (let i = 1; i <= 2; i++) {
      if (action === 'resize') await page.getByRole('slider').press('ArrowDown');
      else await drag(page, 120);
      await expect.poll(() => keys.length).toBe(i);
      if (action === 'move')
        await expect(page.getByTestId('drop-note')).toContainText('Brak połączenia');
      else await expect(page.locator('.staff-head')).toContainText('Anna #' + i);
      await expect(page.getByRole('slider')).toBeVisible();
    }
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    if (action === 'move') {
      await drag(page, 150);
      await expect.poll(() => keys.length).toBe(3);
      expect(keys[2]).not.toBe(keys[0]);
    }
  });
}
for (const undo of [false, true]) {
  test(
    'a concurrent edit is shown after a rejected ' + (undo ? 'undo' : 'move'),
    async ({ page }) => {
      await open(page);
      let version = 1;
      const versions: number[] = [];
      await page.route('**/calendar?*', (r) => r.fulfill({ json: calendar(day, 1, version) }));
      await page.route('**/reschedule', (r) => {
        versions.push(r.request().postDataJSON().version);
        if (undo && versions.length === 1) {
          version = 2;
          return r.fulfill({ json: { version } });
        }
        version = 3;
        return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
      });
      await drag(page, 120);
      if (undo) await page.getByText('Cofnij', { exact: true }).click();
      await expect(page.locator('button.event')).toContainText('Eva 3');
      expect(versions).toEqual(undo ? [1, 2] : [1]);
      await expect(page.getByTestId('drop-note')).toContainText('Ktoś');
    },
  );
}
test('refresh while resizing cannot overwrite another administrator’s edit', async ({ page }) => {
  await open(page);
  const versions: number[] = [];
  await page.route('**/reschedule', (r) => {
    versions.push(r.request().postDataJSON().version);
    return r.fulfill({ json: { version: 3 } });
  });
  const slider = page.getByRole('slider');
  await slider.hover();
  const box = (await slider.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 20);
  await page.route('**/calendar?*', (r) => r.fulfill({ json: calendar(day, 1, 2) }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('button.event')).toContainText('Eva 2');
  await page.mouse.up();
  await expect.poll(() => versions).toEqual([1]);
});
test('overnight visit shows the next day clock time with twelve staff on a small screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, 12);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  const data = calendar(day, 12);
  Object.assign(data.appointments[0]!, {
    time: '23:30',
    start: day + 'T21:30:00Z',
    end: day + 'T22:15:00Z',
    blockedUntil: day + 'T22:15:00Z',
  });
  await page.route('**/calendar?*', (r) => r.fulfill({ json: data }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.staff-head')).toHaveCount(12);
  await page.locator('button.event').scrollIntoViewIfNeeded();
  await expect(page.locator('button.event')).toContainText('23:30–00:15');
});

test('30 second refresh cannot detach the visit under the mouse', async ({ page }) => {
  await page.clock.install();
  await open(page, 2);
  const next = calendar(day, 2, 2);
  next.appointments[0]!.staff = next.staff[1];
  await page.route('**/calendar?*', (r) => r.fulfill({ json: next }));
  const versions: number[] = [];
  await page.route('**/reschedule', (r) => {
    versions.push(r.request().postDataJSON().version);
    return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
  });
  const visit = page.locator('button.event');
  await visit.hover();
  const box = (await visit.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 160, { steps: 5 });
  await expect(page.locator('.is-ghost')).toBeVisible();
  const refresh = page.waitForEvent('requestfinished', (r) => r.url().includes('/calendar?from='));
  await page.clock.fastForward(30000);
  await refresh;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.mouse.up();
  await expect.poll(() => versions).toEqual([1]);
  await expect(page.locator('.is-ghost')).toHaveCount(0);
  await expect(visit).toContainText('Eva 2');
});

test('two administrators drag the same version in parallel', async ({ page, browser }) => {
  const other = await browser.newPage();
  try {
    const pages = [page, other];
    const pending: Route[] = [];
    const updated = calendar(day, 1, 2);
    Object.assign(updated.appointments[0]!, {
      time: '03:00',
      start: day + 'T01:00:00Z',
      end: day + 'T01:45:00Z',
      blockedUntil: day + 'T01:45:00Z',
    });
    await Promise.all(
      pages.map(async (p) => {
        await open(p);
        await p.route('**/calendar?*', (r) => r.fulfill({ json: updated }));
        await p.route('**/reschedule', (r) => {
          pending.push(r);
        });
      }),
    );
    await Promise.all([drag(page, 120), drag(other, 150)]);
    await expect.poll(() => pending.length).toBe(2);
    expect(pending.map((r) => r.request().postDataJSON().version)).toEqual([1, 1]);
    await Promise.all(
      pending.map((r) =>
        r.request().frame().page() === page
          ? r.fulfill({ json: { version: 2 } })
          : r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } }),
      ),
    );
    for (const p of pages) await expect(p.locator('button.event')).toContainText('03:00');
    await expect(other.getByTestId('drop-note')).toContainText('Ktoś');
  } finally {
    await other.close();
  }
});

test('N101: linked time is read-only and occupies only the local specialist’s column', async ({
  page,
}) => {
  await open(page, 2);
  await page.route('**/calendar?*', (r) =>
    r.fulfill({
      json: {
        ...calendar(day, 2),
        linkedBusy: [{ staffId: '0', start: day + 'T02:00:00Z', end: day + 'T02:45:00Z' }],
      },
    }),
  );
  await page.reload();
  const busy = page.locator('[data-staff-col="0"] .block');
  await expect(busy).toHaveText('Blokada');
  await expect(busy).toHaveCSS('height', '60px');
  await expect(page.locator('[data-staff-col="1"] .block')).toHaveCount(0);
  await busy.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('button.event')).toHaveCount(1);
});
