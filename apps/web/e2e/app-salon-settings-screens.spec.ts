import { expect, test, type Page } from '@playwright/test';
import { companyNumberWords } from '../../mobile-business/src/screens/companyNumberWords';
import type { Location, StaffList } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { languageNames } from '../../mobile-business/src/languageNames';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';

// Owner 01.01.2027: rules, questions, languages and legal texts in «Настройки салона».
const url = useAuditPreview();
const SHOTS = process.env.SHOTS;
const shot = (page: Page, name: string) =>
  SHOTS
    ? page.waitForTimeout(450).then(() => page.screenshot({ path: `${SHOTS}/${name}.png` }))
    : undefined;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });

const terms = `# Regulamin — Studio DR

## 1. Kto prowadzi rezerwacje

1. Rezerwacje do salonu Studio DR, Rynek 1, 00-001 Warszawa, prowadzi Studio DR Sp. z o.o., ul. Testowa 5,
   NIP 5260001246.
2. Kontakt: telefon +48600100200.

## 3. Zmiana i odwołanie wizyty

1. Klient może zmienić termin — najpóźniej 2 godziny przed wizytą.
`;
const policy = '# Polityka\n\n## 1. Administrator\n\nAdministratorem jest Studio DR Sp. z o.o.\n';

/** One salon on the "server": it keeps what the app saves. */
async function serveSalon(
  page: Page,
  change: Partial<Location> = {},
  role: 'owner' | 'manager' = 'owner',
) {
  await installAuditSession(page, role);
  await page.route(/cups\/.*\.png/, (route) => route.abort());
  const read = async <T>(path: string) =>
    (await page.evaluate(async (p) => (await fetch(p)).json(), path)) as T;
  await page.goto(url());
  const state = {
    salon: {
      ...(await read<Location>(auditBase)),
      phone: '+48600100200',
      onlineBookingEnabled: true,
      ...change,
    } as Location,
    staff: [] as StaffList,
    company: {
      id: 'org',
      name: 'Studio DR Sp. z o.o.',
      nip: '5260001246' as string | null,
      address: 'ul. Testowa 5' as string | null,
      registryNumber: null as string | null,
      country: 'PL',
      role,
      createdAt: '2026-11-01T08:00:00Z',
    },
    patches: [] as Record<string, unknown>[],
  };
  const [anna] = await read<StaffList>(auditBase + '/staff');
  state.staff = ['Alexandr', 'Ilian', 'Ilya', 'Nazar'].map((displayName, i) => ({
    ...anna!,
    id: 's' + i,
    displayName,
    languages: i === 2 ? ['pl', 'uk'] : ['pl'],
  }));
  await page.route('**' + auditBase, (route) => {
    if (route.request().method() === 'PATCH') {
      const { version, ...patch } = route.request().postDataJSON();
      state.patches.push({ ...patch });
      const missing = state.salon.country === 'PL' ? !state.company.nip : true;
      if (patch.onlineBookingEnabled && missing && !state.salon.bookingTerms)
        return route.fulfill({
          status: 422,
          json: { error: { code: 'LEGAL_TEXTS_REQUIRED', message: 'Texts', details: [] } },
        });
      const after = { ...state.salon, ...patch };
      const lost = after.country !== 'PL' || (!after.phone && !after.email);
      if (state.salon.onlineBookingEnabled && lost && !after.bookingTerms)
        return route.fulfill({
          status: 422,
          json: { error: { code: 'LEGAL_TEXTS_REQUIRED', message: 'Texts', details: [] } },
        });
      const menu = (patch.drinkMenu as { id?: string; name: string }[] | undefined)?.map(
        (row, i) => ({ id: row.id ?? 'new' + i, name: row.name, photoUrl: null }),
      );
      for (const key of ['bookingTerms', 'privacyPolicy']) if (patch[key] === '') patch[key] = null;
      state.salon = {
        ...state.salon,
        ...patch,
        ...(menu ? { drinkMenu: menu } : {}),
        version: version + 1,
      };
    }
    return route.fulfill({ json: state.salon });
  });
  await page.route('**' + auditBase + '/legal-templates', (route) =>
    route.fulfill({
      json: {
        bookingTerms: terms,
        privacyPolicy: policy,
        missing: state.company.nip ? [] : ['{NIP}'],
      },
    }),
  );
  await page.route('**/v1/organizations/org', (route) => {
    if (route.request().method() === 'PATCH')
      Object.assign(state.company, route.request().postDataJSON());
    return route.fulfill({ json: state.company });
  });
  await page.route('**' + auditBase + '/staff', (route) => route.fulfill({ json: state.staff }));
  await page.route('**' + auditBase + '/staff/*/languages', (route) => {
    const id = route.request().url().split('/').at(-2);
    const person = state.staff.find((item) => item.id === id)!;
    person.languages = route.request().postDataJSON().languages;
    return route.fulfill({ json: person });
  });
  await page.goto(url());
  return state;
}

async function openSettings(page: Page, t: (typeof DICTIONARIES)['pl']) {
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(page, t.navigation.settings).click();
}

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

for (const [locale, width] of [
  ['pl', 320],
  ['ru', 390],
  ['uk', 320],
  ['en', 390],
  ['ru', 320],
  ['pl', 390],
] as const)
  test.describe(`${locale} ${width}`, () => {
    test.use({ locale, viewport: { width, height: 844 }, isMobile: true });
    const t = DICTIONARIES[locale];
    const w = t.settings;
    const name = (step: string) => `${locale}-${width}-${step}`;

    test('booking rules: examples follow the choice and one button saves them', async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date('2027-01-15T10:00:00Z'));
      const state = await serveSalon(page, { bookingHorizonDays: 30, slotStepMinutes: 5 });
      await openSettings(page, t);
      await shot(page, name('menu'));
      await button(page, t.salon.rules).click();
      await expect(page.getByText(fill(w.rules.leadExample, { time: '14:00' }))).toBeVisible();
      await expect(page.getByText('10:00, 10:05, 10:10…')).toBeVisible();
      // 15 January + 30 days.
      await expect(page.getByText(/\b14 (lutego|февраля|лютого|February)/)).toBeVisible();
      await expect(button(page, w.save)).toHaveCount(0);
      await shot(page, name('rules'));
      await noOverflow(page);

      await button(page, new RegExp('^' + w.rules.lead)).click();
      await shot(page, name('rules-sheet'));
      await expect(page.getByRole('radio')).toHaveCount(4);
      await page.getByRole('radio').nth(2).click();
      await expect(page.getByText(fill(w.rules.leadExample, { time: '13:00' }))).toBeVisible();
      await expect(button(page, w.save)).toHaveCount(1);
      await expect(page.getByText(t.settings.saveAsk)).toHaveCount(0);

      await button(page, new RegExp('^' + w.rules.deadline)).click();
      await button(page, w.other).click();
      await page.getByRole('textbox').fill('99');
      await page.getByRole('radio', { name: w.rules.units.day }).click();
      await button(page, w.done).click();
      await expect(page.getByText('! ' + w.rules.badTime)).toBeVisible();
      await shot(page, name('rules-other'));
      await page.getByRole('textbox').fill('3');
      await button(page, w.done).click();
      await expect(page.getByText(/15:00.*15:00/)).toBeVisible();
      await shot(page, name('rules-changed'));
      await button(page, w.save).click();
      await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
      await expect(button(page, w.save)).toHaveCount(0);
      expect(state.patches).toEqual([{ minLeadMinutes: 120, clientCancelDeadlineMinutes: 4320 }]);
    });

    test('leaving asks, and the button belongs to the changed section only', async ({ page }) => {
      const state = await serveSalon(page);
      await openSettings(page, t);
      await button(page, t.salon.rules).click();
      await button(page, new RegExp('^' + w.rules.horizon)).click();
      await page.getByRole('radio').first().click();
      const back = button(page, '‹ ' + t.navigation.settings);
      await back.click();
      await expect(page.getByText(w.saveAsk)).toBeVisible();
      await expect(page.getByText(w.changed.rules)).toBeVisible();
      await shot(page, name('leave'));
      await button(page, w.dontSave).click();
      await expect(button(page, t.salon.rules)).toBeVisible();
      await button(page, t.salon.questions).click();
      await expect(button(page, w.save)).toHaveCount(0);
      await back.click();
      await button(page, t.salon.rules).click();
      await expect(page.getByText(new RegExp(' 60 '))).toBeVisible();
      await button(page, new RegExp('^' + w.rules.horizon)).click();
      await page.getByRole('radio').first().click();
      await back.click();
      await button(page, w.save).last().click();
      await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
      await expect(button(page, t.salon.rules)).toBeVisible();
      expect(state.patches).toEqual([{ bookingHorizonDays: 14 }]);
    });

    test('questions: switches and drink tiles', async ({ page }) => {
      const state = await serveSalon(page, {
        askMood: true,
        askDrink: true,
        askNote: true,
        drinkMenu: [
          { id: 'a', name: 'Americano', photoUrl: null },
          { id: 'b', name: 'Cappuccino', photoUrl: null },
          { id: 'c', name: 'Water', photoUrl: null },
        ],
      });
      await openSettings(page, t);
      await button(page, t.salon.questions).click();
      await expect(page.getByText(w.questions.hint)).toBeVisible();
      const tile = (drink: string) => button(page, `${w.questions.drink}: ${drink}`);
      await expect(tile('Water')).toBeVisible();
      const [first, third] = await Promise.all([
        tile('Americano').boundingBox(),
        tile('Water').boundingBox(),
      ]);
      expect(first!.y).toBe(third!.y);
      await shot(page, name('questions'));
      await noOverflow(page);
      await tile('Americano').click();
      await shot(page, name('drink'));
      await button(page, fill(t.services.down, { name: 'Americano' })).click();
      await page.getByRole('textbox').fill('Espresso');
      await button(page, w.done).click();
      await button(page, t.salon.addDrink).click();
      await button(page, w.close).click();
      await expect(tile(w.questions.newDrink)).toHaveCount(0);
      await button(page, t.salon.addDrink).click();
      await page.getByRole('textbox').fill('Sok');
      await button(page, w.done).click();
      await tile('Water').click();
      await button(page, w.questions.remove).click();
      await page.getByRole('switch', { name: w.questions.note }).click();
      await shot(page, name('questions-changed'));
      await button(page, w.save).click();
      await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
      expect(state.patches).toEqual([
        {
          askNote: false,
          drinkMenu: [
            { id: 'b', name: 'Cappuccino' },
            { id: 'a', name: 'Espresso' },
            { name: 'Sok' },
          ],
        },
      ]);
    });

    test('languages: add one and say who speaks it', async ({ page }) => {
      const state = await serveSalon(page);
      await openSettings(page, t);
      await button(page, t.salon.languages).click();
      await expect(button(page, 'Polski: Alexandr, Ilian, Ilya, Nazar')).toBeVisible();
      await expect(button(page, 'Українська: Ilya')).toBeVisible();
      await shot(page, name('languages'));
      await button(page, w.languages.add).click();
      await shot(page, name('languages-add'));
      await page
        .getByRole('textbox', { name: w.languages.search })
        .fill(languageNames[locale].de.slice(0, 4).toLowerCase());
      await button(page, 'Deutsch: ' + languageNames[locale].de).click();
      await expect(page.getByText(w.languages.who)).toBeVisible();
      await expect(button(page, w.save)).toHaveCount(0);
      await page.getByRole('checkbox', { name: 'Ilya' }).click();
      await shot(page, name('language'));
      await button(page, '‹ ' + t.salon.languages).click();
      await expect(page.getByText(w.changed.languages)).toBeVisible();
      await button(page, w.save).last().click();
      await expect(button(page, 'Deutsch: Ilya')).toBeVisible();
      expect(state.staff.map((person) => person.languages)).toEqual([
        ['pl'],
        ['pl'],
        ['pl', 'uk', 'de'],
        ['pl'],
      ]);
      // Nobody speaks it any more: the language leaves the list.
      await button(page, 'Українська: Ilya').click();
      await page.getByRole('checkbox', { name: 'Ilya' }).click();
      await button(page, w.save).click();
      await expect(button(page, 'Deutsch: Ilya')).toBeVisible();
      await expect(button(page, 'Українська: Ilya')).toHaveCount(0);
      await noOverflow(page);
    });

    test('legal texts: ready text, own text and back to the ready one', async ({ page }) => {
      const state = await serveSalon(page);
      await openSettings(page, t);
      await button(page, w.legal.title).click();
      const row = `${w.legal.terms}: ${w.legal.base}`;
      await expect(button(page, `${w.legal.company}: ${w.legal.filled}`)).toBeVisible();
      await shot(page, name('legal'));
      await button(page, row).click();
      await expect(page.getByText('1. Kto prowadzi rezerwacje')).toBeVisible();
      await expect(page.getByText('najpóźniej 2 godziny przed wizytą')).toBeVisible();
      await shot(page, name('legal-text'));
      await button(page, w.legal.edit).click();
      const editor = page.getByRole('textbox', { name: w.legal.terms });
      await expect(editor).toHaveValue(terms);
      await expect(button(page, w.save)).toHaveCount(0);
      await editor.fill('## Nasze zasady\n\nProsimy o punktualność.');
      await shot(page, name('legal-edit'));
      await button(page, w.save).click();
      await expect(page.getByText('Nasze zasady')).toBeVisible();
      await button(page, '‹ ' + w.back).click();
      await expect(button(page, `${w.legal.terms}: ${w.legal.own}`)).toBeVisible();
      await shot(page, name('legal-own'));
      await button(page, `${w.legal.terms}: ${w.legal.own}`).click();
      await button(page, w.legal.edit).click();
      await button(page, w.legal.restore).click();
      await expect(editor).toHaveValue(terms);
      await button(page, w.save).click();
      await expect(page.getByText('1. Kto prowadzi rezerwacje')).toBeVisible();
      expect(state.patches).toEqual([
        { bookingTerms: '## Nasze zasady\n\nProsimy o punktualność.' },
        { bookingTerms: '' },
      ]);
      await noOverflow(page);
    });

    test('online booking without company details leads to them and then switches on', async ({
      page,
    }) => {
      const state = await serveSalon(page, { onlineBookingEnabled: false });
      state.company.nip = null;
      await openSettings(page, t);
      await button(page, t.salon.online).click();
      await page.getByRole('switch', { name: t.salon.online }).click();
      await button(page, w.save).click();
      await expect(page.getByText(w.legal.needCompany)).toBeVisible();
      await shot(page, name('legal-blocked'));
      await button(page, `${w.legal.company}: ${w.legal.fillIn}`).click();
      const nip = page.getByRole('textbox', { name: w.legal.nip });
      await nip.fill('123');
      await button(page, w.save).click();
      await expect(page.getByText('! ' + w.legal.badNip)).toBeVisible();
      await shot(page, name('company'));
      await nip.fill('526-000-12-46');
      await button(page, w.save).click();
      await expect(button(page, `${w.legal.company}: ${w.legal.filled}`)).toBeVisible();
      await button(page, w.save).click();
      await expect(page.getByText(t.salon.saved, { exact: true })).toBeVisible();
      expect(state.company.nip).toBe('5260001246');
      expect(state.salon.onlineBookingEnabled).toBe(true);
    });
  });

test.describe('outside Poland', () => {
  test.use({ viewport: { width: 320, height: 844 }, isMobile: true });
  const t = DICTIONARIES.pl;
  const w = t.settings;
  test('there is no ready text: the salon writes both', async ({ page }) => {
    await serveSalon(page, { country: 'DE', onlineBookingEnabled: false });
    await openSettings(page, t);
    await button(page, w.legal.title).click();
    await expect(button(page, `${w.legal.terms}: ${w.legal.write}`)).toBeVisible();
    await expect(button(page, new RegExp('^' + w.legal.company))).toHaveCount(0);
    await button(page, `${w.legal.privacy}: ${w.legal.write}`).click();
    await button(page, w.legal.write).click();
    // The template is only a start, and it never replaces a written text.
    await button(page, t.salon.useTemplate).click();
    await expect(page.getByRole('textbox')).toHaveValue(policy);
    await expect(button(page, t.salon.useTemplate)).toHaveCount(0);
    await page.getByRole('textbox').fill('Wir speichern Namen und Telefon.');
    await button(page, w.save).click();
    await expect(page.getByText('Wir speichern Namen und Telefon.')).toBeVisible();
  });
  test('a company in the USA enters its EIN', async ({ page }) => {
    const state = await serveSalon(page, { country: 'US', onlineBookingEnabled: false });
    Object.assign(state.company, { country: 'US', nip: null });
    await openSettings(page, t);
    await button(page, w.legal.title).click();
    await button(page, w.legal.company).click();
    const ein = page.getByRole('textbox', { name: companyNumberWords.pl.ein });
    await expect(page.getByText(companyNumberWords.pl.einHint)).toBeVisible();
    await expect(page.getByRole('textbox', { name: w.legal.krs })).toHaveCount(0);
    await ein.fill('123-45-6789');
    await button(page, w.save).click();
    await expect(page.getByText('! ' + companyNumberWords.pl.einHint)).toBeVisible();
    await noOverflow(page);
    await ein.fill('123456789');
    await button(page, w.save).click();
    await expect(button(page, w.legal.company)).toBeVisible();
    expect(state.company.nip).toBe('12-3456789');
  });
  test('the last contact stays while clients book online', async ({ page }) => {
    const state = await serveSalon(page);
    await openSettings(page, t);
    await button(page, t.navigation.salonDetails).click();
    const phone = page.getByRole('textbox', { name: t.salon.phone, exact: true });
    await phone.fill('');
    await button(page, w.save).click();
    await expect(page.getByText('! ' + w.legal.keepContact)).toBeVisible();
    await expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(state.salon.phone).toBe('+48600100200');
  });
  test('a manager reads the company details, the owner changes them', async ({ page }) => {
    await serveSalon(page, {}, 'manager');
    await openSettings(page, t);
    await button(page, w.legal.title).click();
    await button(page, `${w.legal.company}: ${w.legal.filled}`).click();
    await expect(page.getByText(w.legal.ownerOnly)).toBeVisible();
    await expect(page.getByText('5260001246')).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
  });
});
