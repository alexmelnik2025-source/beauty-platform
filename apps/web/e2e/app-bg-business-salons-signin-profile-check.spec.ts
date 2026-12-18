import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import {
  expectAuditTextFits,
  useAuditPreview,
  installAuditSession,
  auditBase,
} from './audit-business';
import { seedBusinessLocale } from './business-locale';

const preview = useAuditPreview();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tokens = { accessToken: 'bg-access', refreshToken: 'bg-refresh' };
const locations = '**/v1/organizations/org/locations';
const branch = {
  id: 'loc',
  name: 'Centrum',
  city: 'Łódź',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
};
const org = { id: 'org', name: 'Studio', role: 'staff' };
const member = {
  id: 'staff',
  userId: 'user',
  displayName: 'Aleksandra ' + 'Kowalska'.repeat(7),
  languages: ['pl'],
  active: true,
};

async function controls(page: Page) {
  const problems = await page
    .locator('[role=button]:visible, input:visible, [role=checkbox]:visible')
    .evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const { left, right, width, height } = node.getBoundingClientRect();
        const name = node.getAttribute('aria-label') || node.textContent?.trim();
        return !name || width < 44 || height < 44 || left < -1 || right > innerWidth + 1
          ? [{ name, width, height, left, right }]
          : [];
      }),
    );
  expect(problems).toEqual([]);
  await expect(page.locator('body')).not.toContainText(
    /\b(?:salons|signIn|profile|salonProfile)\.\w+|undefined/,
  );
}

test.beforeEach(async ({ page }) => {
  await seedBusinessLocale(page);
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404 }));
  await page.route('**/v1/auth/code', (r) => r.fulfill({ json: { channel: 'email' } }));
  await page.route('**/v1/auth/refresh', (r) => r.fulfill({ json: tokens }));
  await page.route('**/v1/auth/logout', (r) => r.fulfill({ status: 204 }));
});

for (const locale of LOCALES) {
  const t = DICTIONARIES[locale];
  for (const width of [320, 390]) {
    test.describe('BG ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 800 } });
      test('code errors, lost response and new session at 130%', async ({ page }) => {
        let attempts = 0;
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**/v1/auth/code/verify', async (r) => {
          const attempt = ++attempts;
          if (attempt === 1) {
            await pending;
            return r.abort();
          }
          if (attempt <= 3)
            return r.fulfill({
              status: attempt === 2 ? 400 : 410,
              json: { error: { code: attempt === 2 ? 'INVALID_CODE' : 'CODE_EXPIRED' } },
            });
          return r.fulfill({ json: tokens });
        });
        await page.route('**/v1/me', (r) =>
          r.fulfill({ json: { user: { id: 'user' }, organizations: attempts === 6 ? [] : [org] } }),
        );
        await page.route(locations, (r) =>
          r.fulfill({
            json:
              attempts === 4
                ? [
                    branch,
                    { ...branch, id: 'blank', name: '   ' },
                    ...Array.from({ length: 10 }, (_, i) => ({
                      ...branch,
                      id: 'b' + i,
                      city: 'City ' + i,
                    })),
                  ]
                : [{ ...branch, id: 'other', name: 'Rynek' }],
          }),
        );
        await page.route(locations + '/loc/staff', (r) => r.fulfill({ json: [member] }));
        await page.route(locations + '/other/staff', (r) =>
          r.fulfill({ json: [{ ...member, displayName: 'Anna' }] }),
        );
        await page.goto(preview());
        const contact = page.getByRole('textbox', { name: t.signIn.contact });
        await expect(contact).toBeVisible();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        const code = page.getByRole('textbox', { name: t.signIn.code, exact: true });
        const send = button(page, t.signIn.sendCode);
        const confirm = button(page, t.signIn.confirm);
        async function start(email: string) {
          await contact.fill(email);
          await send.click();
          await code.fill('012 345');
          await expect(code).toHaveValue('012345');
        }
        await controls(page);
        await start('first@example.org');
        await controls(page);
        try {
          await confirm.dblclick();
          await expect(confirm).toBeDisabled();
          await expect.poll(() => attempts).toBe(1);
        } finally {
          release();
        }
        await expect(page.getByTestId('offline-banner')).toContainText(t.offline.title);
        await expect(code).toHaveValue('012345');
        await expect(code).toHaveAttribute('aria-describedby', 'signin-delivery');
        for (const attempt of [2, 3]) {
          if (attempt === 3) await code.fill('123456');
          await confirm.click();
          await expect(code).toBeFocused();
          await expect(code).toHaveAttribute('aria-invalid', 'true');
          await expect(code).toHaveAccessibleDescription('! ' + t.signIn.badCode);
          await expectAuditTextFits(page.getByRole('alert'));
          expect(attempts).toBe(attempt);
        }
        await send.click();
        await expect(code).toHaveValue('');
        await code.fill('654321');
        await confirm.click();
        const choices = button(page, branch.name);
        await expect(choices).toHaveCount(11);
        await expect(button(page, org.name)).toHaveAccessibleDescription(
          branch.city + ' · ' + t.salons.role.staff,
        );
        await expect(choices.last()).toHaveAccessibleDescription(
          'Studio · City 9 · ' + t.salons.role.staff,
        );
        await controls(page);
        await choices.first().click();
        const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
        const profile = button(page, t.profile.open);
        await more.click();
        await profile.click();
        await expectAuditTextFits(page.getByText(member.displayName, { exact: true }));
        await controls(page);
        await button(page, t.profile.back).click();
        await more.click();
        await button(page, t.signOut).click();
        await expect(contact).toHaveValue('');
        await start('second@example.org');
        await confirm.click();
        await more.click();
        await profile.click();
        await expect(page.getByText('Anna', { exact: true })).toBeVisible();
        await expect(page.getByText('Rynek', { exact: true })).toBeVisible();
        await expect(page.locator('body')).not.toContainText(member.displayName);
        await button(page, t.profile.back).click();
        await more.click();
        await button(page, t.signOut).click();
        await start('empty@example.org');
        await confirm.click();
        await expectAuditTextFits(page.getByText(t.salons.none, { exact: true }));
        await expect(button(page, t.salons.create)).toBeEnabled();
        await controls(page);
      });
    });
  }
}

test.describe('BG portfolio', () => {
  test.use({ locale: 'pl', isMobile: true, viewport: { width: 320, height: 800 } });
  test('cancel, replace rejected file and retry failed upload without losing the caption', async ({
    page,
  }) => {
    const t = DICTIONARIES.pl;
    const p = t.salonProfile;
    await installAuditSession(page, 'staff');
    await page.route('**' + auditBase + '/services', (r) =>
      r.fulfill({ json: [{ id: 'cut', name: 'Cut', staffIds: ['staff'] }] }),
    );
    let uploads = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work = { id: 'w', caption: 'My work', serviceName: 'Cut', url: '/photo.png' };
    await page.route('**' + auditBase + '/photos/portfolio/staff*', async (r) => {
      if (r.request().method() === 'GET') return r.fulfill({ json: uploads === 3 ? [work] : [] });
      expect(new URL(r.request().url()).searchParams.get('caption')).toBe(work.caption);
      uploads++;
      if (uploads === 1)
        return r.fulfill({ status: 415, json: { error: { code: 'UNSUPPORTED_PHOTO' } } });
      if (uploads === 2) {
        await pending;
        return r.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } });
      }
      return r.fulfill({ json: work });
    });
    await page.goto(preview());
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    await button(page, t.profile.open).click();
    await button(page, p.portfolio).click();
    const caption = page.getByRole('textbox', { name: p.caption });
    await caption.fill(work.caption);
    const add = button(page, p.addWork);
    const previewImage = page.getByRole('img', { name: p.addWork });
    async function choose(cancel = false) {
      const picker = page.waitForEvent('filechooser');
      await add.click();
      const chooser = await picker;
      if (cancel) await chooser.element().dispatchEvent('cancel');
      else
        await chooser.setFiles({
          name: 'one.png',
          mimeType: 'image/png',
          buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0AAAAABJRU5ErkJggg==',
            'base64',
          ),
        });
    }
    await choose(true);
    await expect(add).toBeEnabled();
    await choose();
    await expect(previewImage).toBeVisible();
    await button(page, t.staffProfile.cancel).click();
    await expect(previewImage).toHaveCount(0);
    expect(uploads).toBe(0);
    await choose();
    await expect(previewImage).toBeVisible();
    await add.click();
    await expect(page.getByRole('alert')).toContainText(t.salon.photoBadType);
    await expect(previewImage).toHaveCount(0);
    await expect(caption).toHaveValue(work.caption);
    await choose();
    await expect(previewImage).toBeVisible();
    try {
      await add.dblclick();
      await expect.poll(() => uploads).toBe(2);
      await expect(caption).not.toBeEditable();
      await expect(button(page, 'Cut')).toBeDisabled();
    } finally {
      release();
    }
    await expect(page.getByRole('alert')).toContainText(t.error.generic);
    await expect(previewImage).toBeVisible();
    await expect(caption).toHaveValue(work.caption);
    await controls(page);
    await button(page, t.retry).click();
    await expect(button(page, 'My work · Cut')).toBeVisible();
    await expect(caption).toHaveValue('');
    expect(uploads).toBe(3);
  });
});
