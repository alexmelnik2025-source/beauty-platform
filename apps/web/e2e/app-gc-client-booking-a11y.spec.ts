import { expect, test } from '@playwright/test';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { expectFits } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 640 } });
test('booking announces the selected date and held time at 200% text', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    const { path, slot } = await mockBookingSteps(page);
    const b = DICTIONARIES.pl.book;
    await page.goto(app.url + path);
    const heading = page.getByRole('heading', { name: b.chooseMaster, exact: true });
    await expect(heading).toBeVisible();
    const ratio = await heading.evaluate((el) => {
      const size = () => parseFloat(getComputedStyle(el).fontSize);
      const before = size();
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const property of ['font-size', 'line-height']) {
            const value = rule.style.getPropertyValue(property);
            if (value.endsWith('px'))
              rule.style.setProperty(property, parseFloat(value) * 2 + 'px');
          }
        }
      return size() / before;
    });
    expect(ratio).toBeCloseTo(2);
    await expectFits(heading);
    const staff = page.getByRole('button', { name: /^Ola,/ });
    await expectFits(staff);
    await staff.click();
    const date = formatDay(slot.date, 'pl');
    const day = page.getByRole('button', { name: date, exact: true });
    await expect(day).toHaveAttribute('aria-pressed', 'true');
    await expectFits(day);
    const live = page.getByTestId('booking-selection');
    await expect(live).toHaveAttribute('aria-live', 'polite');
    await expect(live).toHaveText(date);
    const time = page.getByRole('button', { name: slot.time, exact: true });
    await expectFits(time);
    await time.click();
    await expect(live).toHaveText(slot.time + ' · ' + date);
    await expect(live).toHaveAttribute('aria-live', 'polite');
    await expectFits(live);
    const next = page.getByTestId('booking-step-footer').getByRole('button', { name: b.next });
    await expectFits(next);
    await expect(next).toBeInViewport({ ratio: 1 });
  } finally {
    app.server.close();
  }
});
