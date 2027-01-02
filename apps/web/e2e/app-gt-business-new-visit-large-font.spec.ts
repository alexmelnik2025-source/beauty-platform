import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { chosenTime, openDetails, openOtherTime } from './new-visit';

const url = useAuditPreview();
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-15T07:00:00Z'));
  await page.route('**' + auditBase + '/staff', (r) =>
    r.fulfill({
      json: [
        {
          id: 'staff',
          displayName: 'Anna Kowalska',
          active: true,
          serviceIds: ['cut'],
          sortOrder: 0,
        },
      ],
    }),
  );
  await page.route('**' + auditBase + '/services', (r) =>
    r.fulfill({
      json: [
        {
          id: 'cut',
          name: 'Strzyżenie i modelowanie',
          active: true,
          staffIds: ['staff'],
          sortOrder: 0,
          durationMinutes: 30,
          priceGrosze: 8000,
        },
      ],
    }),
  );
  await page.route('**' + auditBase + '/availability?*', (r) =>
    r.fulfill({
      json: {
        durationMinutes: 30,
        slots: [
          { date: '2026-12-15', time: '10:00', start: '2026-12-15T09:00:00Z', staffIds: ['staff'] },
        ],
      },
    }),
  );
  await openAuditSalon(page, url());
  await button(page, pl.day.actions).click();
  const sample = button(page, pl.newVisit.title).getByText(pl.newVisit.title);
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
});

async function fits(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
}
async function keyboard(page: Page, label: string) {
  const field = page.getByRole('textbox', { name: label, exact: true });
  await field.focus();
  await page.setViewportSize({ width: 320, height: 400 });
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
}

test('visit choices and contact fields fit at 200%', async ({ page }) => {
  const n = pl.newVisit;
  await button(page, n.title).click();
  const service = button(page, /^Strzyżenie/);
  await fits(service);
  await service.click();
  const skip = page.getByRole('checkbox', { name: 'Nie wysyłaj potwierdzenia' });
  await fits(skip);
  await expect(skip).not.toBeChecked();
  await skip.click();
  await expect(skip).toBeChecked();
  await fits(page.getByText(/^Przypomnienia pozostają/));
  await fits(button(page, n.otherTime));
  await openOtherTime(page, n);
  const walk = page.getByRole('checkbox', { name: n.walkIn });
  await walk.click();
  await fits(walk);
  await expect(skip).toHaveCount(0);
  await walk.click();
  await fits(button(page, '10:00'));
  await button(page, '10:00').click();
  await fits(chosenTime(page, n, '10:00'));
  await fits(button(page, `${n.change}: ${n.time}`));
  await keyboard(page, n.search);
  await page.route('**/v1/organizations/org/customers?*', (r) => r.fulfill({ json: [] }));
  await page.getByRole('textbox', { name: n.search }).fill('Marek');
  await fits(page.getByText(n.noResults, { exact: true }));
  await fits(button(page, n.addClient));
  await button(page, n.addClient).click();
  await fits(page.getByText(n.name, { exact: true }));
  await fits(button(page, n.more));
  await openDetails(page, n);
  await keyboard(page, n.name);
  await keyboard(page, n.phone);
  await keyboard(page, n.email);
  await keyboard(page, n.note);
  await fits(button(page, /^Zapisz wizytę/));
});

test('block target, repetition and reason fit at 200%', async ({ page }) => {
  const b = pl.blocks;
  await button(page, b.add).click();
  await fits(button(page, b.wholeSalon));
  await button(page, b.wholeSalon).click();
  await fits(button(page, 'Anna Kowalska'));
  await fits(button(page, b.repeat));
  await button(page, b.repeat).click();
  await fits(page.getByRole('group', { name: b.weeks }));
  await button(page, b.moreWeeks).click();
  await keyboard(page, b.reason);
  await page.getByRole('textbox', { name: b.reason }).fill('Przerwa');
  await fits(button(page, b.save));
  await button(page, b.cancel).click();
  await expect(button(page, pl.day.actions)).toBeVisible();
});
