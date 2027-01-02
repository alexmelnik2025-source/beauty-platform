import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { formWords } from '../../mobile-business/src/screens/productFormWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const salon = {
  id: 'loc',
  organizationId: 'org',
  name: 'Studio Fryzjerstwa i Pielęgnacji Włosów Warszawa Śródmieście',
  addressLine: 'Aleja Komisji Edukacji Narodowej 123, lokal 45, wejście od strony parku',
  slug: 'studio-fryzjerstwa-warszawa-srodmiescie',
  city: 'Warszawa',
  postalCode: '00-001',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  defaultLocale: 'pl',
  languages: ['pl'],
  drinks: [],
  minLeadMinutes: 60,
  bookingHorizonDays: 30,
  clientCancelDeadlineMinutes: 120,
  slotStepMinutes: 15,
  onlineBookingEnabled: true,
  version: 1,
  latitude: null,
  longitude: null,
};
const other = {
  ...salon,
  id: 'other',
  name: 'Studio Kraków',
  city: 'Kraków',
  slug: 'studio-krakow',
};

async function checkButton(button: Locator) {
  await expect(button).toHaveAccessibleName(/\S/);
  await expectAuditTextFits(button);
  const box = (await button.boundingBox())!;
  expect(Math.min(box.width, box.height), button.toString()).toBeGreaterThanOrEqual(44);
}

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(`${locale} · ${width}px`, () => {
      test.use({ locale, viewport: { width, height: 640 }, isMobile: true, hasTouch: true });
      test('owner chooses a salon, shares its booking link and checks details and photos at 130%', async ({
        page,
      }) => {
        const t = DICTIONARIES[locale];
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const heading = (name: string) => page.getByRole('heading', { name, exact: true });
        const clean = () => expect(page.locator('body')).not.toContainText(/undefined|NaN/);
        await installAuditSession(page, 'owner');
        await page.route('**/v1/organizations/org/locations', (r) =>
          r.fulfill({ json: [other, salon] }),
        );
        await page.route('**' + auditBase, (r) => r.fulfill({ json: salon }));
        await page.route('**' + auditBase + '/photos', (r) =>
          r.fulfill({
            json: [
              { id: 'cover', url: '/cover.svg' },
              { id: 'room', url: '/room.svg' },
            ],
          }),
        );
        await page.route('**/*.svg', (r) =>
          r.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="105"><rect width="140" height="105" fill="green"/></svg>',
          }),
        );
        await page.addInitScript(() =>
          Object.defineProperty(navigator, 'share', {
            value: async (data: ShareData) => {
              document.body.dataset.shared = data.url;
            },
          }),
        );
        await page.goto(preview());
        const title = heading(t.salons.title);
        const font = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const before = await font();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await font()).toBeCloseTo(before * 1.3, 1);
        expect(await page.evaluate(() => innerWidth)).toBe(width);
        await expectAuditTextFits(title);
        for (const choice of [other, salon]) {
          await checkButton(button(choice.name));
          await expect(button(choice.name)).toContainText(choice.city);
          await expect(button(choice.name)).toContainText(t.salons.role.owner);
        }
        await checkButton(button(t.signOut));
        await clean();
        await button(salon.name).click();
        const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
        await more.click();
        const capsule = page.getByRole('tablist').filter({ has: more }).locator('..');
        async function abovePanel(item: Locator) {
          await item.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await expect(item).toBeInViewport({ ratio: 1 });
          const box = (await item.boundingBox())!;
          if (await capsule.count())
            expect(box.y + box.height, item.toString()).toBeLessThanOrEqual(
              (await capsule.boundingBox())!.y,
            );
        }
        const open = button(t.bookingLink.open);
        await checkButton(open);
        const link = page.getByText('/pl/b/' + salon.slug);
        await expectAuditTextFits(link);
        const share = button(t.businessMenu.share);
        await checkButton(share);
        await expect(capsule).toBeVisible();
        await abovePanel(share);
        await share.click();
        await expect(page.locator('body')).toHaveAttribute('data-shared', await link.innerText());
        await clean();
        await open.click();
        await expectAuditTextFits(heading(t.bookingLink.title));
        await expectAuditTextFits(page.getByText('/s/' + salon.slug));
        await checkButton(button(t.businessMenu.share + ': ' + salon.name));
        await checkButton(button(t.navigation.more));
        await abovePanel(button(t.navigation.more));
        await clean();
        await button(t.bookingLink.back).click();
        await button(t.navigation.settings).click();
        await button(t.navigation.salonDetails).click();
        await expectAuditTextFits(heading(t.navigation.salonDetails));
        for (const [name, value] of [
          [t.salon.name, salon.name],
          [t.salon.address, salon.addressLine],
        ] as const) {
          const input = page.getByRole('textbox', { name, exact: true });
          await expect(input).toHaveValue(value);
          await abovePanel(input);
          expect(
            await input.evaluate(
              (el) => el.clientHeight / parseFloat(getComputedStyle(el).fontSize),
            ),
          ).toBeGreaterThan(2.5);
          const overflow = await input.evaluate((el) => [
            el.scrollWidth - el.clientWidth,
            el.scrollHeight - el.clientHeight,
          ]);
          expect.soft(Math.max(...overflow), name).toBeLessThanOrEqual(1);
        }
        await abovePanel(page.getByText(t.salon.mapHint, { exact: true }));
        await clean();
        await button('‹ ' + t.navigation.settings).click();
        await button(t.salon.photos).click();
        await expectAuditTextFits(heading(formWords[locale].photos));
        for (const n of ['1', '2']) {
          const name = fill(t.salon.photo, { n });
          const photo = page.getByRole('img', { name, exact: true });
          await abovePanel(photo);
          await expect
            .poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalWidth))
            .toBeGreaterThan(0);
          for (const label of [t.salonProfile.earlier, t.salonProfile.later]) {
            await checkButton(button(label + ' · ' + name));
          }
          if (n === '2') await checkButton(button(t.salonProfile.setCover + ' · ' + name));
          await checkButton(button(t.salon.photoRemove + ': ' + name));
        }
        await checkButton(button(t.salon.photoAdd));
        await abovePanel(button(t.salon.photoAdd));
        await clean();
      });
    });
  }
}
