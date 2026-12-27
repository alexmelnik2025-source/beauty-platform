import { expect, test, type Route } from '@playwright/test';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingAccount } from './booking-account';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
const base = '**/v1/public/locations/studio-nz';

for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    const width = locale === 'pl' || locale === 'uk' ? 320 : 390;
    test.use({ locale, timezoneId: 'America/Los_Angeles', viewport: { width, height: 750 } });
    test('busy slot, refreshed availability and return to the held time at 130%', async ({
      page,
    }) => {
      const { slot, path } = await mockBookingSteps(page);
      await mockBookingAccount(page, locale);
      const t = DICTIONARIES[locale];
      const b = t.book;
      const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
      const slots = Array.from({ length: 90 }, (_, i) => {
        const time = String(9 + Math.floor(i / 6)).padStart(2, '0') + ':' + String(i % 6) + '0';
        return {
          ...slot,
          time,
          start: slot.date + 'T' + time + ':00+01:00',
          discountPercent: i === 89 ? 20 : null,
        };
      });
      const requests: Route[] = [];
      let taken = false;
      // Empty days are hidden once the range loads unless already selected.
      let finishLoading!: () => void;
      const loading = new Promise<void>((resolve) => {
        finishLoading = resolve;
      });
      await page.route(base + '/availability?*', async (r) => {
        await loading;
        const params = new URL(r.request().url()).searchParams;
        const available = slots.filter(
          (s) =>
            s.date >= params.get('from')! &&
            s.date <= params.get('to')! &&
            (!taken || s.time !== '23:50'),
        );
        return r.fulfill({ json: { slots: available } });
      });
      await page.route(base + '/holds', (r) => {
        requests.push(r);
        if (requests.length > 1) return r.fallback();
      });
      await page.goto(app.url + path.replace('/pl/', '/' + locale + '/'));
      await enlargeText(page.getByRole('heading', { name: b.chooseMaster, exact: true }), width);
      await button(/^Ola,/).click();
      await expect(page.getByRole('heading', { name: b.pickTime, exact: true })).toBeVisible();
      const times = page.getByRole('group', { name: b.evening, exact: true }).getByRole('button');

      const next = page.getByTestId('booking-step-footer').getByRole('button', { name: b.next });
      try {
        await button(formatDay('2027-01-13', locale)).click();
      } finally {
        finishLoading();
      }
      await expect(page.getByText(b.noSlotsDay, { exact: true })).toBeVisible();
      await expect(next).toHaveCount(0);
      await button(formatDay(slot.date, locale)).click();
      await expect(times).toHaveCount(36);
      const last = button(/^23:50/);
      await expect(last).toHaveAccessibleName(new RegExp(t.visit.discount + ' −20%'));
      await last.scrollIntoViewIfNeeded();
      expect(
        await times.evaluateAll((elements) =>
          elements.every((el) => {
            const box = el.getBoundingClientRect();
            return (
              box.width >= 44 &&
              box.height >= 44 &&
              box.left >= 0 &&
              box.right <= innerWidth + 1 &&
              el.scrollWidth <= el.clientWidth + 1
            );
          }),
        ),
      ).toBe(true);
      await last.evaluate((el) => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
      });
      await expect(last).toHaveAttribute('aria-pressed', 'true');
      await expect(button(slot.time)).toBeDisabled();
      await expect.poll(() => requests.length).toBe(1);
      expect(requests[0]!.request().postDataJSON().start).toBe(slots[89]!.start);
      taken = true;
      await requests[0]!.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
      await expect(page.getByRole('alert')).toHaveText(t.visit.slotTaken);
      await expect(last).toHaveCount(0);
      await button(slot.time).click();
      const phone = page.getByRole('textbox', { name: b.phone, exact: true });
      await phone.fill('600100200');
      await page.setViewportSize({ width, height: 420 });
      await expect(next).toBeInViewport({ ratio: 1 });
      await expect(phone).toBeInViewport({ ratio: 1 });
      await page.setViewportSize({ width, height: 750 });
      await button(b.back).click();
      await expect(button(slot.time)).toHaveAttribute('aria-pressed', 'true');
      await button(slot.time).click();
      await expect(phone).toHaveValue('600100200');
      expect(requests).toHaveLength(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}
