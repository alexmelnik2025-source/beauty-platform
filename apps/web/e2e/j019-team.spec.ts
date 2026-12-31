import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { expectAuditTextFits } from './audit-business';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { openBusinessMenu, serveApp } from './mobile-app';

test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

test('J019: owner invites a specialist without a phone, cancels and sets staff rights', async ({
  page,
  request,
}) => {
  const { base, ownerAccessToken, login } = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + ownerAccessToken };
  async function read(path: string) {
    const response = await request.get(base + path, { headers });
    await expect(response).toBeOK();
    return response.json();
  }
  const [location] = await read('/locations');
  const displayName = 'Kowalska'.repeat(10);
  const profile = await request.post(base + '/locations/' + location.id + '/staff', {
    headers,
    data: { displayName },
  });
  await expect(profile).toBeOK();
  const { id: staffMemberId } = await profile.json();
  const email = 'j019-' + randomUUID() + '@example.com';
  const app = await serveApp('mobile-business');
  try {
    await seedBusinessLocale(page);
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      (await login('owner')).refreshToken,
    );
    await page.goto(app.url);
    await openBusinessMenu(page, 'Zespół i grafik');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const heading = page.getByRole('heading', { name: 'Zespół', exact: true });
    await expect(heading).toBeVisible();
    const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await fontSize();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await fontSize()).toBeCloseTo(normal * 2, 1);
    await expect(button('EJ Staff')).toBeVisible();
    await expectAuditTextFits(button(displayName));
    await button(displayName).click();
    await button('Dostęp do aplikacji').click();
    await expect(page.getByText('Bez konta')).toBeVisible();
    const invite = button('Zaproś: ' + displayName);
    await expectAuditTextFits(invite);
    await invite.click();
    await page.getByLabel('E-mail', { exact: true }).fill(email);
    await button('Wyślij zaproszenie').click();
    await expect(page.getByText('Zaproszenie wysłane, czeka · ' + email)).toBeVisible();
    expect(await read('/invitations')).toContainEqual(
      expect.objectContaining({
        email,
        staffMemberId,
        role: 'staff',
        phone: null,
        status: 'pending',
        locationIds: [location.id],
      }),
    );
    await button('Anuluj zaproszenie: ' + displayName).click();
    await expect(invite).toBeEnabled();
    expect(await read('/invitations')).not.toContainEqual(expect.objectContaining({ email }));
    await button('‹ Zespół').click();
    await button('Więcej').click();
    await button('Uprawnienia').click();
    await button('+ Nowa kategoria').click();
    await page.getByLabel('Nazwa (np. Senior, Stażysta)').fill('Senior');
    const contacts = page.getByRole('checkbox', { name: 'Widzi telefon i e-mail klienta' });
    await expect(contacts).not.toBeChecked();
    await expectAuditTextFits(contacts);
    await contacts.click();
    await expect(contacts).toBeChecked();
    await button('Zapisz').click();
    await expect(page.getByText('Kategoria zapisana.')).toBeVisible();
    await button('Zmień: EJ staff').click();
    await button('Ustaw osobno').click();
    await button('Senior').click();
    await button('Zapisz').click();
    await expect(page.getByText('Uprawnienia zapisane.')).toBeVisible();
    const staff = await login('staff');
    async function checkContacts(allowed: boolean) {
      const rights = await request.get(base + '/permissions', {
        headers: { Authorization: 'Bearer ' + staff.accessToken },
      });
      await expect(rights).toBeOK();
      expect(await rights.json()).toMatchObject({
        me: { role: 'staff', permissions: { viewClientContacts: allowed, viewClientNotes: false } },
      });
    }
    await checkContacts(true);

    await button('Zmień: Senior').click();
    await expect(contacts).toBeChecked();
    await contacts.click();
    await expect(contacts).not.toBeChecked();
    await button('Zapisz').click();
    await expect(page.getByText('Kategoria zapisana.')).toBeVisible();
    await checkContacts(false);
  } finally {
    app.server.close();
  }
});
