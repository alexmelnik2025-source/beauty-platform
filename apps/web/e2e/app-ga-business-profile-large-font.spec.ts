import { SPOKEN } from '../../mobile-business/src/profile';
import { alertSettingsWords } from '../../mobile-business/src/screens/staffAlertSettingsWords';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
const service = {
  id: 'cut',
  name: 'Modelowanie długich włosów',
  active: true,
  staffIds: ['staff'],
};
async function open(page: Page, role: 'staff' | 'owner') {
  await installAuditSession(page, role);
  await page.route('**' + auditBase + '/services', (r) => r.fulfill({ json: [service] }));
  await page.route('**/organizations/org/{members,invitations}', (r) => r.fulfill({ json: [] }));
  await openAuditSalon(page, url());
  const sample = tab(page, pl.navigation.calendar).getByText(pl.navigation.calendar);
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await tab(page, pl.navigation.more).click();
  expect(await page.evaluate(() => innerWidth)).toBe(320);
}
async function tap(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
  expect(
    await control.evaluate(
      (el) =>
        document.documentElement.scrollWidth === innerWidth && el.scrollWidth <= el.clientWidth + 1,
    ),
  ).toBe(true);
  await control.click();
}

test('personal languages and long portfolio captions at 200%', async ({ page }) => {
  await open(page, 'staff');
  const caption = 'Koloryzacja włosów i pielęgnacja '.repeat(6).trim();
  await page.route('**/portfolio/staff*', (r) =>
    r.fulfill({ json: [{ id: 'w', url: '/w.png', caption, serviceName: service.name }] }),
  );
  await tap(button(page, pl.profile.open));
  await tap(button(page, pl.newVisit.change));
  await tap(page.getByRole('checkbox', { name: SPOKEN[1]!.name }));
  await expectAuditTextFits(button(page, pl.profile.save));
  await tap(button(page, pl.salonProfile.portfolio));
  const title = caption + ' · ' + service.name;
  await tap(button(page, title));
  const label = page.getByText(title, { exact: true }).last();
  await expectAuditTextFits(label);
  const bottom = await label.evaluate((el) => {
    el.scrollIntoView({ block: 'end' });
    return el.getBoundingClientRect().bottom - innerHeight;
  });
  expect(bottom).toBeLessThanOrEqual(1);
  await expect(label).toBeInViewport();
  await tap(button(page, pl.visit.close));
});

test('team languages at 200%', async ({ page }) => {
  await open(page, 'owner');
  await page.route('**' + auditBase + '/staff', (r) =>
    r.fulfill({
      json: [
        { id: 'staff', displayName: 'Anna', active: true, languages: SPOKEN.map((l) => l.code) },
      ],
    }),
  );
  await tap(button(page, pl.businessMenu.teamAndHours));
  await button(page, 'Anna').click();
  await tap(page.getByRole('button', { name: new RegExp(pl.team.languages) }));
  await tap(page.getByRole('checkbox', { name: SPOKEN[1]!.name }));
});

test('staff profile at 200%', async ({ page }) => {
  await open(page, 'owner');
  await button(page, pl.businessMenu.teamAndHours).click();
  await button(page, pl.schedule.teamOpen).click();
  await button(page, 'Anna').click();
  await tap(button(page, pl.staffProfile.edit));
  const check = page.getByRole('checkbox', { name: service.name });
  await tap(check);
  await expect(check).toBeChecked();
  await expectAuditTextFits(check);
  await expectAuditTextFits(button(page, pl.staffProfile.save));
});
const switches = {
  morningSummary: true,
  unclosedVisits: true,
  awaitingApproval: false,
  lowStock: true,
  shopOrders: true,
  syncFailure: true,
  monthlySummary: true,
  masterStatement: true,
  noShowRebookOffer: false,
};
test('alert switches at 200%', async ({ page }) => {
  const words = alertSettingsWords.pl;
  await open(page, 'owner');
  await page.route('**/v1/me/notifications?*', (r) => r.fulfill({ json: [] }));
  await page.route('**/staff-alert-settings', (r) =>
    r.fulfill({
      json: { ...switches, awaitingApprovalHours: 2, tillDifferenceGrosze: 500, version: 1 },
    }),
  );
  await button(page, pl.notifications.open).click();
  await tap(button(page, words.title));
  const toggle = page.getByRole('switch', { name: words.awaitingApproval });
  for (const key of Object.keys(switches) as (keyof typeof switches)[])
    await expectAuditTextFits(page.getByRole('switch', { name: words[key], exact: true }));
  await tap(toggle);
  await expect(toggle).toBeChecked();
  await tap(button(page, words.hours.replace('{n}', '3')));
  await expectAuditTextFits(button(page, words.save));
});
