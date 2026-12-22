import { expect, test, type Page, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

const preview = useAuditPreview();
const base = '**' + auditBase;
const portfolio = base + '/photos/portfolio/staff';
const service = {
  id: 'cut',
  name: 'Cut',
  staffIds: ['staff'],
  active: true,
  sortOrder: 0,
  priceGrosze: 8000,
  durationMinutes: 30,
  bufferMinutes: 0,
  categoryId: null,
  wishPhotos: false,
};
const work = { id: 'w', caption: 'Fale', serviceName: service.name, url: '/w.png' };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function tap(control: Locator) {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  await control.click();
}

async function open(page: Page, locale: keyof typeof DICTIONARIES, section: string) {
  const t = DICTIONARIES[locale];
  await page.goto(preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  const sample = page.getByText(section, { exact: true });
  const fontSize = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const size = await fontSize();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await fontSize()).toBeCloseTo(size * 1.3, 1);
  expect(await page.evaluate(() => innerWidth)).toBe(page.viewportSize()!.width);
  await button(page, section).click();
}

async function pick(page: Page, label: string) {
  const picker = page.waitForEvent('filechooser');
  await tap(button(page, label));
  await (
    await picker
  ).setFiles({
    name: 'one.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0AAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
}

for (const locale of ['pl', 'uk'] as const) {
  test.describe('portfolio ' + locale, () => {
    test.use({
      locale,
      isMobile: true,
      viewport: { width: locale === 'pl' ? 320 : 390, height: 800 },
    });
    test(
      locale === 'pl'
        ? 'checks a lost upload and deletion'
        : 'keeps photos across failed service and gallery reads',
      async ({ page }) => {
        const t = DICTIONARIES[locale];
        const p = t.salonProfile;
        await installAuditSession(page, 'staff');
        let reads = 0,
          services = 0,
          posts = 0,
          deletes = 0;
        const lost = locale === 'pl';
        await page.route(base + '/services', (r) =>
          ++services === 1 && !lost
            ? r.fulfill({ status: 503, json: {} })
            : r.fulfill({ json: [service] }),
        );
        await page.route(portfolio + '*', (r) => {
          if (r.request().method() === 'POST') {
            posts++;
            return lost ? r.abort('connectionreset') : r.fulfill({ status: 204 });
          }
          if (++reads === 2) return r.fulfill({ status: 503, json: {} });
          return r.fulfill({
            json: [{ ...work, id: 'old', caption: 'Old' }, ...(posts && !deletes ? [work] : [])],
          });
        });
        await page.route(portfolio + '/w', (r) => {
          deletes++;
          return r.abort('connectionreset');
        });
        await open(page, locale, t.profile.open);
        await tap(button(page, p.portfolio));
        const old = button(page, 'Old · Cut');
        await expect(old).toBeVisible();
        if (!lost) {
          await expect(page.getByText(t.staffProfile.noServices)).toHaveCount(0);
          await tap(button(page, t.retry));
        }
        await expect(button(page, service.name)).toBeVisible();
        expect(reads).toBe(1);
        const caption = page.getByRole('textbox', { name: p.caption });
        await caption.fill(work.caption);
        await pick(page, p.addWork);
        await expect(page.getByRole('img', { name: p.addWork })).toBeVisible();
        await tap(button(page, p.addWork));
        await expect(button(page, t.retry)).toBeVisible();
        await expect(old).toBeVisible();
        if (!lost) await expect(page.getByText(t.salon.photoAdded)).toBeVisible();
        else {
          await expect(page.getByRole('alert')).toHaveText(t.offline.title);
          await expect(
            page.getByText(t.error.network.split('. ').slice(1).join('. ')),
          ).toBeVisible();
        }
        await tap(button(page, t.retry));
        if (lost) {
          await expect(page.getByRole('alert')).toHaveText(t.error.generic);
          await expect(caption).toHaveValue(work.caption);
          expect(posts).toBe(1);
          await tap(button(page, t.retry));
        }
        const added = button(page, 'Fale · Cut');
        await expect(added).toBeVisible();
        await expect(caption).toHaveValue('');
        expect(posts).toBe(1);
        expect(services).toBe(lost ? 1 : 2);
        if (lost) {
          await tap(button(page, t.staffProfile.photoRemove + ' · Fale'));
          await tap(button(page, t.salon.photoRemoveYes));
          await expect(page.getByText(t.salon.photoRemoved)).toBeVisible();
          await expect(added).toHaveCount(0);
          expect(deletes).toBe(1);
        }
      },
    );
  });
}

test.describe('languages', () => {
  test.use({ locale: 'en', isMobile: true, viewport: { width: 320, height: 800 } });
  test('recognizes saved languages after the response is lost', async ({ page }) => {
    const t = DICTIONARIES.en;
    await installAuditSession(page, 'staff');
    await open(page, 'en', t.profile.open);
    await button(page, t.newVisit.change).click();
    let writes = 0;
    await page.route(base + '/staff', (r) =>
      r.fulfill({ json: [{ id: 'staff', displayName: 'Anna', languages: ['en', 'pl'] }] }),
    );
    await page.route(base + '/staff/staff/languages', (r) => {
      writes++;
      return r.abort();
    });
    await tap(page.getByRole('checkbox', { name: 'English' }));
    await tap(button(page, t.profile.save));
    await expect(page.getByRole('status')).toHaveText(t.profile.saved);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(writes).toBe(1);
  });
});

test.describe('service image', () => {
  test.use({ locale: 'ru', isMobile: true, viewport: { width: 390, height: 800 } });
  test('checks both writes after losing the service image responses', async ({ page }) => {
    const t = DICTIONARIES.ru;
    await installAuditSession(page, 'owner');
    let photoUrl: string | null = '/old.png';
    const writes: string[] = [];
    await page.route(base + '/services', (r) => r.fulfill({ json: [{ ...service, photoUrl }] }));
    await page.route(base + '/services/cut', (r) => r.fulfill({ json: { ...service, photoUrl } }));
    await page.route(base + '/service-categories', (r) => r.fulfill({ json: [] }));
    await page.route(base + '/staff-prices', (r) =>
      r.fulfill({ json: { prices: [], durations: [] } }),
    );
    await page.route(base + '/photos/services/cut', (r) => {
      writes.push(r.request().method());
      photoUrl = r.request().method() === 'PUT' ? '/new.png' : null;
      return r.abort('connectionreset');
    });
    await open(page, 'ru', t.services.open);
    await button(page, service.name).click();
    await pick(page, t.staffProfile.photoChange);
    const image = page.getByRole('img', { name: service.name });
    await expect(image).toHaveAttribute('src', /new.png$/);
    await tap(button(page, t.staffProfile.photoRemove));
    await expect(image).toHaveCount(0);
    expect(writes).toEqual(['PUT', 'DELETE']);
  });
});
