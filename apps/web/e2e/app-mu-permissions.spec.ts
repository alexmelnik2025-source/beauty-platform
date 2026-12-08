import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { installAuditSession, scaleAuditText } from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl' });

test('failed category update restores ticks, keeps the name and allows one retry', async ({
  page,
}) => {
  const app = await serveApp('mobile-business');
  try {
    await installAuditSession(page, 'owner');
    const org = '**/v1/organizations/org/';
    const category = {
      id: 'cat',
      name: 'Senior',
      version: 3,
      memberCount: 0,
      permissions: { viewClientContacts: true },
    };
    for (const [path, json] of Object.entries({
      members: [],
      invitations: [],
      'staff-categories': [category],
      permissions: {
        permissions: [{ key: 'viewClientContacts', default: false }],
        me: { role: 'owner', access: 'owner', permissions: { manageTeam: true } },
      },
    }))
      await page.route(org + path, (route) => route.fulfill({ json }));
    const writes: unknown[] = [];
    await page.route(org + 'staff-categories/cat', (route) => {
      const body = route.request().postDataJSON();
      writes.push(body);
      return writes.length === 1
        ? route.abort()
        : route.fulfill({ json: { ...category, ...body, version: 4 } });
    });
    await page.goto(app.url);
    await openBusinessMenu(page, pl.businessMenu.teamAndHours);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button(pl.navigation.more).click();
    await button(pl.rights.open).click();
    await scaleAuditText(page, page.getByText('Senior', { exact: true }));
    await button(pl.rights.change + ': Senior').click();
    const name = 'Starszy specjalista '.repeat(3).trim();
    const field = page.getByRole('textbox', { name: pl.rights.categoryName });
    const tick = page.getByRole('checkbox', { name: pl.rights.names.viewClientContacts });
    await field.fill(name);
    await tick.uncheck();
    await button(pl.rights.save).click();
    await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
      pl.offline.title,
    );
    await expect(tick).toBeChecked();
    await expect(field).toHaveValue(name);
    await tick.uncheck();
    await button(pl.rights.save).click();
    await expect(page.getByText(pl.rights.categorySaved)).toBeVisible();
    await expect(button(pl.rights.change + ': ' + name)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    expect(writes).toEqual(
      Array(2).fill({ name, version: 3, permissions: { viewClientContacts: false } }),
    );
  } finally {
    app.server.close();
  }
});
