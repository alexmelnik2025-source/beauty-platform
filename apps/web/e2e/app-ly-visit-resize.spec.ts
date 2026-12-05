import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

for (const width of [390, 1280]) {
  test.describe('resize at ' + width + 'px', () => {
    test.use({ locale: 'pl', viewport: { width, height: 900 } });
    test('previews the end, saves once, reloads and rolls back a conflict', async ({ page }) => {
      const t = DICTIONARIES.pl;
      const date = '2026-12-05';
      const start = date + 'T12:00:00+01:00';
      const staff = {
        id: 'staff',
        displayName: 'Anna',
        days: [{ date, intervals: [{ start: '11:00', end: '14:00' }] }],
      };
      let visit = {
        id: 'visit',
        start,
        end: date + 'T13:00:00+01:00',
        version: 3,
        staff,
        status: 'confirmed',
        date,
        time: '12:00',
        service: { id: 's', name: 'Cut' },
      };
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date(date + 'T07:00:00Z'));
      await page.route('**' + auditBase + '/calendar?**', (r) =>
        r.fulfill({
          json: {
            from: date,
            to: date,
            location: { timezone: 'Europe/Warsaw', slotStepMinutes: 15 },
            staff: [staff],
            appointments: [visit],
            blocks: [],
            timeOff: [],
          },
        }),
      );
      const writes: unknown[] = [];
      await page.route('**' + auditBase + '/appointments/visit/reschedule', (r) => {
        const body = r.request().postDataJSON();
        writes.push(body);
        if (writes.length > 1)
          return r.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
        visit = {
          ...visit,
          end: new Date(Date.parse(body.start) + body.durationMinutes * 60_000).toISOString(),
          version: visit.version + 1,
        };
        return r.fulfill({ json: visit });
      });
      const app = await serveApp('mobile-business');
      const grid = page.getByRole('button', { name: t.touch.grid, exact: true });
      const handle = page.getByTestId('resize-visit');
      async function resize(delta: number, preview: string) {
        await handle.scrollIntoViewIfNeeded();
        const box = (await handle.boundingBox())!;
        const x = box.x + 10,
          y = box.y + 10;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + delta);
        await expect(page.getByText(preview, { exact: true })).toBeVisible();
        await page.mouse.up();
        await page.mouse.up();
      }
      try {
        await page.goto(app.url);
        await grid.click();
        await resize(30, '12:00–13:15');
        const saved = page.getByRole('button', {
          name: t.visit.title + ' · Cut 12:00–13:15',
          exact: true,
        });
        await expect(saved).toBeVisible();
        expect(writes).toEqual([{ start, version: 3, durationMinutes: 75 }]);
        await page.reload();
        await grid.click();
        await expect(saved).toBeVisible();
        await resize(-30, '12:00–13:00');
        await expect(page.getByText(t.newVisit.problem.taken, { exact: true })).toBeVisible();
        await expect(page.getByText('12:00–13:00', { exact: true })).toHaveCount(0);
        await expect(saved).toBeVisible();
        expect(writes).toEqual([
          { start, version: 3, durationMinutes: 75 },
          { start, version: 4, durationMinutes: 60 },
        ]);
      } finally {
        app.server.close();
      }
    });
  });
}
