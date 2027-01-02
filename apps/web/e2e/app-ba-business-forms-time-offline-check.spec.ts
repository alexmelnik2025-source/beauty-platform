import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function checkControl(control: Locator) {
  await expectAuditTextFits(control);
  const box = (await control.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

for (const locale of LOCALES)
  for (const width of [320, 390]) {
    const t = DICTIONARIES[locale];
    test.describe('BA ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      test.beforeEach(async ({ page }) => {
        await installAuditSession(page, 'owner');
        await page.clock.setFixedTime(new Date('2027-01-04T07:00:00Z'));
      });
      async function open(page: Page) {
        await page.goto(preview());
        const tab = page.getByRole('tab', { name: t.navigation.more, exact: true });
        const size = () => tab.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const before = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(before * 1.3, 1);
        return tab;
      }
      test.afterEach(async ({ page }) => {
        await expect(page.locator('body')).not.toContainText(
          /\b(?:services|touch|offline)\.\w+|\{\w+\}|\bundefined\b/,
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });

      test('network recovery, inline validation and service draft lifecycle', async ({ page }) => {
        const s = t.services;
        let online = false;
        const services: unknown[] = [];
        await page.route(base + '/service-categories', (r) =>
          online ? r.fulfill({ json: [] }) : r.abort(),
        );
        await page.route(base + '/staff-prices', (r) =>
          r.fulfill({ json: { prices: [], durations: [] } }),
        );
        await page.route(base + '/services', (r) => {
          if (r.request().method() === 'POST') {
            const created = {
              ...r.request().postDataJSON(),
              id: 'cut',
              version: 1,
              staffIds: [],
              sortOrder: 0,
            };
            services.push(created);
            return r.fulfill({ status: 201, json: created });
          }
          return r.fulfill({ json: services });
        });
        const more = await open(page);
        await more.click();
        const enter = button(page, s.open);
        await enter.click();
        const banner = page.getByTestId('offline-banner');
        await expect(banner.getByRole('alert')).toHaveText(t.offline.title);
        await expectAuditTextFits(banner);
        const retry = button(page, t.offline.retry);
        await checkControl(retry);
        await button(page, s.back).click({ trial: true });
        online = true;
        await retry.click();
        await expect(banner).toHaveCount(0);
        const add = button(page, s.addService);
        await add.click();
        const name = page.getByRole('textbox', { name: s.name, exact: true });
        const price = page.getByRole('textbox', {
          name: fill(s.price, { currency: 'zł' }),
          exact: true,
        });
        const save = button(page, s.save);
        await price.fill('45');
        await save.click();
        await expect(name).toBeFocused();
        await expect(name).toHaveAttribute('aria-invalid', 'true');
        await expect(name).toHaveAccessibleDescription('! ' + s.problem.name);
        await expectAuditTextFits(name.locator('..').getByRole('alert'));
        await checkControl(name);
        await name.fill('Cut');
        await expect(name).toHaveAttribute('aria-invalid', 'false');
        await button(page, s.back).click();
        await enter.click();
        await expect(name).toHaveValue('Cut');
        await expect(price).toHaveValue('45');
        await save.click();
        await expect(page.getByText(fill(s.copied, { name: 'Cut' }))).toBeVisible();
        expect(services).toMatchObject([{ name: 'Cut', priceGrosze: 4500 }]);
        await button(page, s.back).click();
        await enter.click();
        await add.click();
        await expect(name).toHaveValue('');
        await expect(price).toHaveValue('');
      });

      test('calendar steps and midnight are scoped to the correct wheel', async ({ page }) => {
        const steps: Partial<Record<(typeof LOCALES)[number], number>> = {
          pl: 10,
          en: 15,
          uk: 5,
          ru: 30,
        };
        const step = steps[locale] ?? 15;
        const date = '2027-01-04';
        await page.route(base + '/calendar?**', (r) =>
          r.fulfill({
            json: {
              from: date,
              to: date,
              location: { timezone: 'Europe/Warsaw', slotStepMinutes: step },
              staff: [
                {
                  id: 'staff',
                  active: true,
                  displayName: 'Anna',
                  days: [{ date, intervals: [{ start: '09:00', end: '12:00' }] }],
                },
              ],
              timeOff: [],
              appointments: [],
              blocks: [],
            },
          }),
        );
        await open(page);
        await page.getByTestId('free-09:00').click({ position: { x: 10, y: 2 } });
        await button(page, t.blocks.add).click();
        const u = t.touch;
        const wheel = (field: string, unit: string) =>
          page.getByRole('group', { name: field + ' · ' + unit, exact: true });
        const start = button(page, u.start + ' · 09:00');
        await checkControl(start);
        await start.click();
        await expect(wheel(u.start, u.hours).getByRole('button')).toHaveCount(24);
        const minutes = wheel(u.start, u.minutes);
        await expect(minutes.getByRole('button')).toHaveCount(60 / step);
        const next = button(page, u.minutes + ' ' + step);
        await checkControl(next);
        // Change the hour while the minute wheel is still settling.
        await next.evaluate((row, hourLabel) => {
          const list = row.parentElement!.parentElement!;
          const hour = document.querySelector<HTMLElement>('[aria-label="' + hourLabel + '"]')!;
          list.addEventListener('scroll', () => requestAnimationFrame(() => hour.click()), {
            once: true,
          });
          list.scrollTop = row.getBoundingClientRect().height * 0.8;
        }, u.hours + ' 0');
        await button(page, u.start + ' · 00:' + String(step).padStart(2, '0')).click();
        await page
          .getByRole('button', { name: new RegExp('^' + u.end + ' · \\d\\d:\\d\\d$') })
          .click();
        await button(page, u.hours + ' 24').click();
        await expect(button(page, u.end + ' · 24:00')).toBeVisible();
        await expect(wheel(u.end, u.minutes).getByRole('button')).toHaveCount(1);
        await expect(button(page, u.minutes + ' 0')).toHaveAttribute('aria-pressed', 'true');
        await button(page, u.hours + ' 23').click();
        await button(page, u.minutes + ' ' + (60 - step)).click();
        await checkControl(button(page, u.end + ' · 23:' + (60 - step)));
      });
    });
  }
