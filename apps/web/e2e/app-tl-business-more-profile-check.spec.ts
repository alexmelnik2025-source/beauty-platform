import { expect, test, type Page } from '@playwright/test';
import { staffLanguageCodes } from '../../mobile-business/src/staffLanguageCodes';
import { DICTIONARIES, LANGUAGE_NAMES, LOCALES, fill } from '../../mobile-business/src/i18n';
import { bookingLinkLabels } from '../../mobile-business/src/screens/bookingLinkLabels';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const spokenLabels = {
  pl: 'Mówi: polski, ukraiński, rosyjski, białoruski, angielski',
  uk: 'Розмовляє: польською, українською, російською, білоруською, англійською',
  ru: 'Говорит: по-польски, по-украински, по-русски, по-белорусски, по-английски',
  en: 'Speaks: Polish, Ukrainian, Russian, Belarusian, English',
  lt: 'Kalba: lenkų, ukrainiečių, rusų, baltarusių, anglų',
  de: 'Spricht: Polnisch, Ukrainisch, Russisch, Belarussisch, Englisch',
  fr: 'Parle: polonais, ukrainien, russe, biélorusse, anglais',
  es: 'Habla: polaco, ucraniano, ruso, bielorruso, inglés',
  it: 'Parla: polacco, ucraino, russo, bielorusso, inglese',
  pt: 'Fala: polaco, ucraniano, russo, bielorrusso, inglês',
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function layout(page: Page) {
  const controls = page.locator(
    ':is([role=button],[role=checkbox],[role=switch],input,textarea):visible',
  );
  const problems = await controls.evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const { left, right, width, height } = node.getBoundingClientRect();
      const clipped =
        node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1;
      const label = node.getAttribute('aria-label') || node.textContent?.trim();
      return clipped ||
        !label ||
        left < -0.5 ||
        right > innerWidth + 0.5 ||
        width < 44 ||
        height < 44
        ? [{ label, left, right, width, height, clipped }]
        : [];
    }),
  );
  expect(problems).toEqual([]);
  for (const heading of await page.getByRole('heading').all()) await expectAuditTextFits(heading);
}

for (const locale of LOCALES) {
  const t = DICTIONARIES[locale];
  for (const width of [320, 390]) {
    test.describe(`TL ${locale} ${width}`, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 800 } });
      test('first salon', async ({ page }) => {
        await installAuditSession(page, 'owner');
        await page.route('**/v1/me', (r) =>
          r.fulfill({ json: { user: { id: 'user' }, organizations: [] } }),
        );
        await page.goto(preview());
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await button(page, t.salons.create).click();
        await expectAuditTextFits(button(page, t.salon.choiceChange + ': ' + t.salonCountry.zone));
        await expectAuditTextFits(
          button(page, t.salon.choiceChange + ': ' + t.salonCountry.location),
        );
        await expectAuditTextFits(
          button(page, t.salon.choiceChange + ': ' + t.salonCountry.company),
        );
        await button(page, t.salon.choiceChange + ': ' + t.salonCountry.location).click();
        await expect(page.getByRole('radio', { checked: true })).toHaveCount(1);
        await expectAuditTextFits(page.getByRole('radio'));
        await page.getByRole('radio').click();
        await expect(page.getByLabel(t.salon.currency + ': PLN')).toBeVisible();
        await layout(page);
      });
      test('staff profile without assigned services', async ({ page }) => {
        await installAuditSession(page, 'manager');
        await page.goto(preview());
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await button(page, t.businessMenu.teamAndHours).click();
        await button(page, t.schedule.teamOpen).click();
        await button(page, 'Anna').click();
        await expectAuditTextFits(page.getByText(t.staffProfile.noServices, { exact: true }));
        await expect(
          page.getByText(fill(t.staffProfile.servicesCount, { count: '0', all: '0' })),
        ).toHaveCount(0);
        await button(page, t.staffProfile.edit).click();
        await expectAuditTextFits(button(page, t.staffProfile.save));
        await layout(page);
      });
      for (const role of ['owner', 'manager', 'staff'] as const) {
        test(role, async ({ page }) => {
          await installAuditSession(page, role);
          const name = 'Studio Aleksandra Kowalska';
          await page.route('**/v1/organizations/org/locations', (r) =>
            r.fulfill({
              json: ['loc', 'other'].map((id, i) => ({
                id,
                name,
                city: i ? 'Gdańsk' : 'Warszawa',
                currency: 'PLN',
              })),
            }),
          );
          await page.route('**' + auditBase + '/staff', (r) =>
            r.fulfill({
              json: [
                {
                  id: 'staff',
                  userId: role === 'staff' ? 'user' : null,
                  displayName: name,
                  active: true,
                  languages: ['pl', 'uk', 'ru', 'be', 'en'],
                },
              ],
            }),
          );
          await page.route('**/portfolio/staff', (r) => r.fulfill({ json: [] }));
          await page.addInitScript(() => {
            let calls = 0;
            Object.defineProperty(navigator, 'share', {
              value: async () => {
                if (++calls === 2) throw new DOMException('Cancelled', 'AbortError');
              },
            });
          });
          await page.goto(preview());
          const title = page.getByRole('heading', { name: t.salons.title });
          const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const before = await size();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          expect(await size()).toBeCloseTo(before * 1.3, 1);
          const salon = button(page, name).filter({ hasText: 'Warszawa' });
          await expect(salon).toHaveAccessibleDescription(
            'Studio DR · Warszawa · ' + t.salons.role[role],
          );
          await expectAuditTextFits(salon);
          await layout(page);
          await salon.click();
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          await expect(button(page, t.changeSalon)).toBeVisible();
          for (const tab of await page.getByRole('tab').all()) {
            const label = (await tab.getAttribute('aria-label')) || (await tab.innerText());
            await expect(button(page, label)).toHaveCount(0);
          }
          await layout(page);
          if (role === 'staff') {
            await expect(button(page, t.bookingLink.open)).toHaveCount(0);
            await expect(button(page, t.navigation.settings)).toHaveCount(0);
            await button(page, t.profile.open).click();
            const codes = page.getByText('PL UA RU BY EN', { exact: true });
            await expectAuditTextFits(codes);
            await expect(codes).toHaveAttribute(
              'aria-label',
              spokenLabels[locale as keyof typeof spokenLabels] ??
                staffLanguageCodes(['pl', 'uk', 'ru', 'be', 'en'], locale)!.label,
            );
            await button(page, t.newVisit.change).click();
            await button(page, t.salonProfile.portfolio).click();
            await expect(page.getByText(t.staffProfile.noServices)).toBeVisible();
            await expect(page.getByText('0 / 20')).toHaveCount(0);
            await layout(page);
            await button(page, t.profile.back).click();
          } else {
            await button(page, t.businessMenu.share).click();
            await expect(page.getByText(bookingLinkLabels(t).shared)).toBeVisible();
            await button(page, t.bookingLink.open).click();
            await button(page, t.businessMenu.share + ': Studio DR').click();
            await expect(page.getByText(bookingLinkLabels(t).cancelled)).toBeVisible();
            await button(page, t.navigation.more).click();
            await button(page, name).click();
            await expect(page.getByTestId('staff-qr')).toBeVisible();
            await layout(page);
            await button(page, t.bookingLink.back).click();
          }
          const next = locale === 'uk' ? 'en' : 'uk';
          await button(page, t.language + ': ' + LANGUAGE_NAMES[locale]).click();
          await layout(page);
          await button(page, (next === 'uk' ? 'UA' : 'EN') + ' · ' + LANGUAGE_NAMES[next]).click();
          await button(page, DICTIONARIES[next].changeSalon).click();
          await expect(
            page.getByRole('heading', { name: DICTIONARIES[next].salons.title }),
          ).toBeVisible();
        });
      }
    });
  }
}

test('portfolio retries a dropped read and removes a photo only once', async ({ page }) => {
  const t = DICTIONARIES.pl;
  await installAuditSession(page, 'staff');
  let reads = 0;
  let deletes = 0;
  await page.route('**/portfolio/staff', (route) =>
    ++reads === 1
      ? route.abort()
      : route.fulfill({
          json: [{ id: 'w', caption: 'Fale', serviceName: 'Cięcie', url: '/photo.png' }],
        }),
  );
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/portfolio/staff/w', async (route) => {
    deletes++;
    await pending;
    await route.fulfill({ status: 204 });
  });
  await page.goto(preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(page, t.profile.open).click();
  await button(page, t.salonProfile.portfolio).click();
  await expect(page.getByRole('alert')).toHaveText(t.offline.title);
  await button(page, t.offline.retry).click();
  await button(page, t.staffProfile.photoRemove + ' · Fale').click();
  await expect.poll(() => reads).toBe(2);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const confirm = button(page, t.salon.photoRemoveYes);
  await confirm.dblclick();
  await expect(confirm).toBeDisabled();
  release();
  await expect(button(page, 'Fale · Cięcie')).toHaveCount(0);
  expect(deletes).toBe(1);
});
