import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { mockBookingAccount } from './booking-account';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

const business = useAuditPreview();
let client: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  client = await serveApp('mobile-client');
});
test.afterAll(() => client?.server.close());

const words = {
  pl: {
    heading: 'Wybierz specjalistę',
    any: 'Dowolny specjalista',
    time: 'Wybierz termin',
    more: 'Więcej',
    all: 'Specjaliści: wszyscy',
    selected: 'Specjaliści: wybrano 1',
  },
  de: {
    heading: 'Fachkraft wählen',
    any: 'Beliebige Fachkraft',
    time: 'Uhrzeit wählen',
    more: 'Mehr',
    all: 'Fachkräfte: alle',
    selected: 'Fachkräfte: 1 ausgewählt',
  },
};

for (const language of ['pl', 'de'] as const) {
  const copy = words[language];
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(language + ' ' + width + ' ' + colorScheme, () => {
        test.use({
          locale: language === 'pl' ? 'pl-PL' : 'de-DE',
          viewport: { width, height: 800 },
          isMobile: true,
          colorScheme,
        });

        test('client chooses any specialist and reaches time selection', async ({ page }) => {
          const { path } = await mockBookingSteps(page);
          await mockBookingAccount(page, language);
          await page.goto(client.url + path.replace('/pl/', '/' + language + '/'));
          await expectAuditTextFits(page.getByRole('heading', { name: copy.heading, exact: true }));
          const any = page.getByText(copy.any, { exact: true });
          await expectAuditTextFits(any);
          await any.click();
          await expectAuditTextFits(page.getByRole('heading', { name: copy.time, exact: true }));
          await expect(page.getByRole('button', { name: '11:00', exact: true })).toBeVisible();
        });

        test('salon limits a promotion to one specialist', async ({ page }) => {
          await installAuditSession(page, 'owner');
          await page.route('**' + auditBase + '/happy-hours', (route) =>
            route.fulfill({ json: { rules: [] } }),
          );
          await page.goto(business());
          const h = DICTIONARIES[language].happyHours;
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          await page.getByRole('tab', { name: copy.more, exact: true }).click();
          await button(h.open).click();
          await button(h.add).click();
          await button(h.scheduled).click();
          await expectAuditTextFits(button(copy.all));
          await button(copy.all).click();
          await button('Anna').click();
          await expectAuditTextFits(button(copy.selected));
        });
      });
    }
  }
}
