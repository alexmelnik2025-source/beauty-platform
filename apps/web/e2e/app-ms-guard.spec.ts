import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, scaleAuditText } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

test('guard keeps input through field errors and a failed save, then retries once', async ({
  page,
}) => {
  const app = await serveApp('mobile-business');
  const g = pl.guard;
  const guard = '**' + auditBase + '/cancellation-guard';
  const settings = {
    enabled: true,
    maxChanges: 2,
    windowHours: 36,
    lateCancelMinutes: null,
    maxNoShows: 1,
    action: 'approval',
    version: 4,
  };
  const writes: unknown[] = [];
  try {
    await installAuditSession(page, 'owner');
    await page.route(guard + '/clients', (route) =>
      route.fulfill({ json: { currency: 'PLN', items: [] } }),
    );
    await page.route(guard, (route) => {
      if (route.request().method() !== 'PUT') return route.fulfill({ json: settings });
      const data = route.request().postDataJSON();
      writes.push(data);
      if (writes.length === 1)
        return route.fulfill({
          status: 400,
          json: {
            error: {
              details: ['maxChanges', 'maxNoShows'].map((path) => ({ path, message: 'invalid' })),
            },
          },
        });
      if (writes.length === 2) return route.abort();
      return route.fulfill({ json: { ...data, version: data.version + 1 } });
    });
    await page.goto(app.url);
    await openBusinessMenu(page, g.open);
    await expect(page.getByText(g.none, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: g.rulesChange }).click();
    const changes = page.getByRole('textbox', { name: g.changes, exact: true });
    const misses = page.getByRole('textbox', { name: g.noShows, exact: true });
    const save = page.getByRole('button', { name: g.rulesSave, exact: true });
    await scaleAuditText(page, changes);
    await changes.fill('4');
    await save.click();
    await expect(changes).toHaveAccessibleDescription('! ' + g.problem.changes);
    await expect(misses).toHaveAccessibleDescription('! ' + g.problem.noShows);
    await changes.fill('5');
    await expect(misses).toHaveAttribute('aria-invalid', 'true');
    await misses.fill('3');
    await save.click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(changes).toHaveValue('5');
    await expect(misses).toHaveValue('3');
    await save.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    await expect(page.getByText(g.rulesSaved, { exact: true })).toBeVisible();
    const expected = { ...settings, maxChanges: 5, maxNoShows: 3 };
    expect(writes).toEqual([{ ...settings, maxChanges: 4 }, expected, expected]);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button(g.turnOff).click();
    await button(g.no).click();
    await expect.poll(() => writes).toHaveLength(3);
    await button(g.turnOff).click();
    await button(g.offYes).click();
    await expect(page.getByText(g.offList, { exact: true })).toBeVisible();
    await button(g.turnOn).click();
    await expect(page.getByText(g.none, { exact: true })).toBeVisible();
    expect(writes.slice(3)).toEqual([
      { ...expected, enabled: false, version: 5 },
      { ...expected, enabled: true, version: 6 },
    ]);
  } finally {
    app.server.close();
  }
});
