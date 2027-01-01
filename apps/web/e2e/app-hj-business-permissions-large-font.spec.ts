import { expect, test, type Locator } from '@playwright/test';
import { LANGUAGE_NAMES, LOCALES, DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const t = DICTIONARIES.pl;
const salonName = 'Wielkopolskie Studio Warszawa';
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

async function fits(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
  await control.click({ trial: true });
}

test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.route('**/v1/organizations/org/locations', (route) =>
    route.fulfill({
      json: ['loc', 'second'].map((id, i) => ({
        id,
        organizationId: 'org',
        name: i ? 'Studio DR' : salonName,
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        country: 'PL',
      })),
    }),
  );
  await openAuditSalon(page, url());
  const choice = page.getByRole('button', { name: salonName });
  const sample = choice.getByText(salonName);
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await fits(choice);
  await choice.click();
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
});

test('salon menu, languages and guard rules fit at 200%', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const guard = '**' + auditBase + '/cancellation-guard';
  await page.route(guard, (route) =>
    route.fulfill({
      json: {
        enabled: true,
        maxChanges: null,
        windowHours: 720,
        lateCancelMinutes: null,
        maxNoShows: 2,
        action: 'approval',
        version: 1,
      },
    }),
  );
  await page.route(guard + '/clients', (route) =>
    route.fulfill({ json: { currency: 'PLN', items: [] } }),
  );
  await expectAuditTextFits(page.getByRole('heading', { name: salonName }));
  const initials = page.getByText('WW', { exact: true });
  await expectAuditTextFits(initials);
  expect(
    await initials.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    }),
  ).toBe(1);
  const picker = button(t.language + ': ' + LANGUAGE_NAMES.pl);
  await fits(picker);
  await picker.click();
  for (const locale of LOCALES)
    await fits(
      page.getByRole('button', { name: new RegExp(' · ' + LANGUAGE_NAMES[locale] + '$') }),
    );
  await button('PL · Polski').click();
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await fits(button(t.guard.open));
  await button(t.guard.open).click();
  await fits(button(t.guard.rulesChange));
  await button(t.guard.rulesChange).click();
  const misses = page.getByRole('textbox', { name: t.guard.noShows });
  await expect(misses).toHaveValue('2');
  await misses.fill('3');
  await fits(button(t.guard.rulesSave));
});

test('member permissions expand and can be changed at 200%', async ({ page }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const name = 'Aleksandra ' + 'Kowalska'.repeat(4);
  const org = '**/v1/organizations/org/';
  await page.route(org + 'members', (route) =>
    route.fulfill({
      json: [
        {
          membershipId: 'member',
          role: 'staff',
          access: 'specialist',
          status: 'active',
          locationIds: ['loc'],
          user: { id: 'member', name, email: 'member@example.com' },
          version: 1,
          staffCategoryId: null,
          overrides: {},
        },
      ],
    }),
  );
  for (const path of ['invitations', 'staff-categories'])
    await page.route(org + path, (route) => route.fulfill({ json: [] }));
  await fits(button(t.businessMenu.teamAndHours));
  await button(t.businessMenu.teamAndHours).click();
  await button(t.navigation.more).click();
  await fits(button(t.rights.open));
  await button(t.rights.open).click();
  const details = button(t.rights.allPermissions + ': ' + name);
  await fits(details);
  await details.click();
  await expect(details).toHaveAttribute('aria-expanded', 'true');
  await expectAuditTextFits(page.getByText(name, { exact: true }));
  await button(t.rights.change + ': ' + name).click();
  for (const level of Object.values(t.rights.levels))
    await fits(page.getByRole('radio', { name: level, exact: true }));
  await fits(button(t.rights.tune));
  await button(t.rights.tune).click();
  const allow = page.getByRole('radio', {
    name: t.rights.names.viewClientContacts + ': ' + t.rights.allow,
    exact: true,
  });
  await fits(allow);
  await allow.click();
  await expect(allow).toBeChecked();
  await fits(button(t.rights.save));
});
