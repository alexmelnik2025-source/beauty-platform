import { expect, test } from '@playwright/test';
import { DICTIONARIES, LANGUAGE_NAMES } from '../../mobile-business/src/i18n';
import { scaleAuditText, expectAuditTextFits } from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 740 }, locale: 'pl-PL', isMobile: true });

test('a contact rejected by the server stays focused and its error follows the language', async ({
  page,
}) => {
  await page.route('**/v1/auth/code', (route) =>
    route.fulfill({
      status: 400,
      json: {
        error: { code: 'VALIDATION_ERROR', details: [{ path: 'email', message: 'Invalid email' }] },
      },
    }),
  );
  await page.goto(app.url);
  await scaleAuditText(page, page.getByRole('heading', { name: DICTIONARIES.pl.signIn.title }));
  const contact = page.getByRole('textbox');
  await contact.fill('owner@example.org');
  await page.getByRole('button', { name: DICTIONARIES.pl.signIn.sendCode }).click();
  await expect(contact).toBeFocused();
  await expect(contact).toHaveAttribute('aria-invalid', 'true');
  await page
    .getByRole('button', { name: DICTIONARIES.pl.language + ': ' + LANGUAGE_NAMES.pl })
    .click();
  const ukrainian = page.getByRole('button', { name: 'UA · ' + LANGUAGE_NAMES.uk });
  const bounds = await ukrainian.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(44);
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
  await ukrainian.click();
  await expect(contact).toHaveAccessibleName(DICTIONARIES.uk.signIn.contact);
  await expect(contact).toHaveAccessibleDescription('! ' + DICTIONARIES.uk.signIn.badContact);
  await expectAuditTextFits(page.getByRole('alert'));
  await expect(contact).toHaveValue('owner@example.org');
});
