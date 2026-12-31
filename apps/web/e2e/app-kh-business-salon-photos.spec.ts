import { expect, test, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, scaleAuditText } from './audit-business';
import { serveApp, openBusinessMenu, openBusinessTeamHours } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
const path = '**' + auditBase;
const p = pl.salonProfile;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0AAAAABJRU5ErkJggg==',
  'base64',
);

for (const width of [320, 1280]) {
  test.describe('Polish gallery at ' + width, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('retries the remaining upload, changes the cover and completes the profile', async ({
      page,
    }) => {
      await installAuditSession(page, 'owner');
      const ids = ['a', 'b'];
      let attempts = 0;
      await page.route(path + '/photos/profile', (r) =>
        r.fulfill({
          json: {
            cover: true,
            salon: ids.length >= 3,
            description: true,
            address: true,
            hours: true,
            services: true,
            portraits: true,
            images: true,
            portfolio: true,
          },
        }),
      );
      await page.route(path + '/photos', (r) => {
        if (r.request().method() === 'GET')
          return r.fulfill({ json: ids.map((id) => ({ id, url: '/photo/' + id })) });
        if (++attempts === 1) return r.abort('connectionreset');
        ids.push('c');
        return r.fulfill({ json: { id: 'c', url: '/photo/c' } });
      });
      let order: string[] = [];
      await page.route(path + '/photos/order', (r) => {
        order = r.request().postDataJSON().ids;
        return r.fulfill({ status: 204 });
      });
      await page.goto(app.url);
      await openBusinessMenu(page, pl.navigation.settings);
      const heading = page.getByRole('heading', { name: p.title + ' · 89%' });
      await expect(heading).toBeVisible();
      if (width === 320) await scaleAuditText(page, heading);
      await expect(page.getByRole('button', { name: /^Zdjęcia salonu/ })).toHaveCount(1);
      await button(page, pl.setup.todoLabel + ' · ' + p.salon).click();
      await expect(
        page.getByLabel(pl.salon.photo.replace('{n}', '1'), { exact: true }),
      ).toBeVisible();
      const add = button(page, pl.salon.photoAdd);
      const bounds = await add.boundingBox();
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      expect(bounds!.width).toBeGreaterThanOrEqual(44);
      const choose = page.waitForEvent('filechooser');
      await add.click();
      await (await choose).setFiles({ name: 'one.png', mimeType: 'image/png', buffer: png });
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await button(page, pl.day.refresh).click();
      const cover = page.getByRole('button', {
        name: p.setCover + ' · ' + pl.salon.photo.replace('{n}', '3'),
        exact: true,
      });
      await cover.click();
      await expect.poll(() => order).toEqual(['c', 'a', 'b']);
      await button(page, '‹ ' + pl.navigation.settings).click();
      await expect(heading).toHaveCount(0);
      expect(attempts).toBe(2);
    });
  });
}
test('a specialist sees the gallery of a colleague without portfolio editing controls', async ({
  page,
}) => {
  await installAuditSession(page, 'staff', { manageTeam: true });
  await page.route(path + '/staff', async (r) => {
    await r.fulfill({
      json: [
        {
          id: 'other',
          locationId: 'loc',
          userId: null,
          displayName: 'Marta',
          active: true,
          languages: [],
          specialties: [],
          serviceIds: [],
          sortOrder: 0,
          version: 1,
        },
      ],
    });
  });
  const work = { id: 'w', caption: 'Fale', serviceName: 'Cięcie', url: '/work.png' };
  await page.route(path + '/photos/portfolio/other', (r) => r.fulfill({ json: [work] }));
  await page.goto(app.url);
  await openBusinessTeamHours(page);
  await button(page, 'Marta').click();
  await button(page, p.portfolio).click();
  await button(page, 'Fale · Cięcie').click();
  await expect(button(page, pl.visit.close)).toBeVisible();
  await button(page, pl.visit.close).click();
  await expect(button(page, p.addWork)).toHaveCount(0);
  await expect(button(page, pl.staffProfile.photoRemove + ' · Fale')).toHaveCount(0);
});

const service = {
  id: 'cut',
  name: 'Cięcie',
  staffIds: ['staff'],
  active: true,
  sortOrder: 0,
  priceGrosze: 8000,
  durationMinutes: 30,
  bufferMinutes: 0,
  categoryId: null,
  wishPhotos: false,
};
async function pick(page: Page, label: string) {
  const chooser = page.waitForEvent('filechooser');
  await button(page, label).click();
  await (await chooser).setFiles({ name: 'one.png', mimeType: 'image/png', buffer: png });
}

test('a service photo can be added, replaced and removed from its card', async ({ page }) => {
  await installAuditSession(page, 'owner');
  let photoUrl: string | null = null;
  const writes: string[] = [];
  await page.route(path + '/services', (r) => r.fulfill({ json: [service] }));
  await page.route(path + '/services/cut', (r) => r.fulfill({ json: { ...service, photoUrl } }));
  await page.route(path + '/service-categories', (r) => r.fulfill({ json: [] }));
  await page.route(path + '/staff-prices', (r) =>
    r.fulfill({ json: { prices: [], durations: [] } }),
  );
  await page.route(path + '/photos/services/cut', (r) => {
    const method = r.request().method();
    writes.push(method);
    photoUrl = method === 'PUT' ? '/photo/' + writes.length : null;
    return r.fulfill({ status: 204 });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, pl.services.open);
  await button(page, service.name).click();
  await pick(page, pl.staffProfile.photoAdd);
  const image = page.getByRole('img', { name: service.name });
  await expect(image).toHaveAttribute('src', /photo\/1$/);
  await pick(page, pl.staffProfile.photoChange);
  await expect(image).toHaveAttribute('src', /photo\/2$/);
  await button(page, pl.staffProfile.photoRemove).click();
  await expect(image).toHaveCount(0);
  expect(writes).toEqual(['PUT', 'PUT', 'DELETE']);
});

test('a specialist confirms a work photo, retries it with the caption and removes it', async ({
  page,
}) => {
  await installAuditSession(page, 'staff');
  let posts = 0;
  let works: { id: string; caption: string; url: string; serviceName: string }[] = [];
  await page.route(path + '/services', (r) => r.fulfill({ json: [service] }));
  await page.route(path + '/photos/portfolio/staff*', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: works });
    posts++;
    const params = new URL(r.request().url()).searchParams;
    expect(params.get('serviceId')).toBe('cut');
    expect(params.get('caption')).toBe('Fale');
    if (posts === 1) return r.abort('connectionreset');
    works = [{ id: 'w', caption: 'Fale', url: '/photo.png', serviceName: service.name }];
    return r.fulfill({ status: 204 });
  });
  await page.route(path + '/photos/portfolio/staff/w', (r) => {
    works = [];
    return r.fulfill({ status: 204 });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, pl.profile.open);
  await button(page, p.portfolio).click();
  await page.getByRole('textbox', { name: p.caption }).fill('Fale');
  await pick(page, p.addWork);
  await expect(page.getByRole('img', { name: p.addWork })).toBeVisible();
  expect(posts).toBe(0);
  await button(page, p.addWork).click();
  await expect(page.getByRole('textbox', { name: p.caption })).toHaveValue('Fale');
  await button(page, pl.retry).click();
  const work = button(page, 'Fale · Cięcie');
  await expect(work).toBeVisible();
  await button(page, pl.staffProfile.photoRemove + ' · Fale').click();
  await button(page, pl.salon.photoRemoveYes).click();
  await expect(work).toHaveCount(0);
  expect(posts).toBe(2);
});
