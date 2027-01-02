import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { lookWords } from '../../mobile-business/src/locales/lookWords';
import { BASE, textOn, THEMES, withBrand } from '../../mobile-business/src/palette';
import { auditBase, installAuditSession, salon, useAuditPreview } from './audit-business';

// Everyone's own colours and the salon's brand colour (owner 02.01.2027).
const preview = useAuditPreview();
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });

const t = DICTIONARIES.pl;
const w = lookWords.pl;
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openMore(page: Page) {
  await page.goto(preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
}

test('each theme repaints the app at once, stays on the screen and is there after a restart', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await openMore(page);
  await button(page, w.look).click();
  const look = page.getByTestId('look');
  const radio = (name: string) => look.getByRole('radio', { name, exact: true });
  await expect(look.getByRole('radio')).toHaveCount(THEMES.length);
  await expect(radio('Classic')).toBeChecked();
  for (const name of [...THEMES.slice(1), 'Classic', 'Graphite'] as const) {
    await radio(name).click();
    await expect(radio(name)).toBeChecked();
    await expect(look.getByRole('radio', { checked: true })).toHaveCount(1);
    await expect(look.getByRole('heading', { name: w.look })).toHaveCSS(
      'color',
      rgb(BASE[name].ink),
    );
    expect(await radio(name).evaluate((tile) => getComputedStyle(tile).backgroundColor)).toBe(
      rgb(BASE[name].card),
    );
  }

  await page.reload();
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  const share = button(page, w.look);
  await expect(share.getByText(w.look)).toHaveCSS('color', rgb(BASE.Graphite.ink));
});

test('the next person on the same phone starts with their own colours', async ({ page }) => {
  await installAuditSession(page, 'staff');
  await page.addInitScript(() => {
    localStorage.setItem('beauty.business.theme', 'Midnight');
    localStorage.setItem('beauty.business.theme.somebody-else', 'Midnight');
  });
  await openMore(page);
  await expect(button(page, w.look).getByText(w.look)).toHaveCSS('color', rgb(BASE.Classic.ink));
  await button(page, w.look).click();
  await expect(page.getByRole('radio', { name: 'Classic', exact: true })).toBeChecked();
});

test('only the owner sees the brand colour', async ({ page }) => {
  await installAuditSession(page, 'manager');
  await openMore(page);
  await expect(button(page, w.look)).toBeVisible();
  await expect(button(page, t.navigation.settings)).toBeVisible();
  await expect(button(page, w.brand)).toHaveCount(0);
});

test('the owner looks at a colour on both themes and saves it once', async ({ page }) => {
  await installAuditSession(page, 'owner');
  let current = { ...salon, version: 4, brandColor: null as string | null };
  const sent: unknown[] = [];
  await page.route('**' + auditBase, async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { version: number; brandColor: string | null };
      sent.push(body);
      if (sent.length === 1) {
        // Somebody saved other settings meanwhile.
        current = { ...current, version: 5 };
        await route.fulfill({
          status: 409,
          json: { error: { code: 'VERSION_CONFLICT', message: 'changed' } },
        });
        return;
      }
      current = { ...current, brandColor: body.brandColor, version: current.version + 1 };
    }
    await route.fulfill({ json: current });
  });
  await openMore(page);
  await button(page, w.brand).click();
  const screen = page.getByTestId('brand-color');
  const save = screen.getByRole('button', { name: t.salon.save, exact: true });
  await expect(screen.getByRole('radio', { name: w.none })).toBeChecked();
  await expect(save).toBeDisabled();

  await screen.getByTestId('brand-#761F35').click();
  const label = (theme: string) =>
    screen
      .getByTestId('brand-preview-' + theme)
      .getByText(w.book, { exact: true })
      .last();
  const fillOf = (theme: string) =>
    label(theme).evaluate((text) => getComputedStyle(text.parentElement!).backgroundColor);
  expect(await fillOf('Classic')).toBe(rgb('#761F35'));
  const dark = withBrand(BASE.Midnight, '#761F35').accent;
  expect(await fillOf('Midnight')).toBe(rgb(dark));
  await expect(label('Midnight')).toHaveCSS('color', rgb(textOn(dark)));
  expect(sent).toEqual([]);

  await save.click();
  await expect(screen.getByText(t.salon.changedMeanwhile)).toBeVisible();
  await expect(screen.getByTestId('brand-#761F35')).toBeChecked();
  await save.click();
  await expect(screen.getByText(t.salon.saved)).toBeVisible();
  await expect(save).toBeDisabled();
  expect(sent).toEqual([
    { brandColor: '#761F35', version: 4 },
    { brandColor: '#761F35', version: 5 },
  ]);
  // The owner's own app keeps its colours.
  await expect(screen.getByRole('heading', { name: w.brand })).toHaveCSS(
    'color',
    rgb(BASE.Classic.ink),
  );

  await screen.getByRole('radio', { name: w.none }).click();
  await save.click();
  await expect(screen.getByText(t.salon.saved)).toBeVisible();
  expect(sent.at(-1)).toEqual({ brandColor: null, version: 6 });
});
