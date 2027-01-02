import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { POLISH_DRINKS } from '../components/wishes/wishes';
import { DICTIONARIES, LOCALES, type Locale } from '../lib/i18n/locales';

/** A page loads the texts of its own language, not of all of them. */

const web = join(__dirname, '..');

test('code of the browser does not import the texts of the languages', () => {
  // Server components: their code stays on the server.
  const server = [
    'app/[locale]/c/layout.tsx',
    'app/[locale]/salons/page.tsx',
    'lib/page-title.ts',
    'lib/seo.ts',
  ];
  const files = execFileSync('git', ['ls-files', 'app', 'components', 'lib'], { cwd: web })
    .toString()
    .split('\n')
    .filter(
      (f) => /\.tsx?$/.test(f) && !/^lib\/i18n\/(locales|[a-z]{2}|publicE[ns]US)\.ts$/.test(f),
    );
  expect(files.length).toBeGreaterThan(50);
  const dictionary = new RegExp(
    `^(?:import|export)\\s+(?!type\\b)[^;]*?from\\s+'(?:@/lib|\\.{1,2}(?:/[\\w.]+)*)/(?:i18n/)?(?:locales|${LOCALES.join('|')})'`,
    'm',
  );
  const found = files.filter((f) => dictionary.test(readFileSync(join(web, f), 'utf8')));
  expect(found.sort()).toEqual(server);
  for (const f of server) expect(readFileSync(join(web, f), 'utf8')).not.toContain("'use client'");
});

test('the standard drinks are recognised by their Polish names', () => {
  expect(POLISH_DRINKS).toEqual(DICTIONARIES.pl.wishes.drink);
});

/** The languages whose texts are in the scripts the page has loaded. */
async function loaded(page: Page, path: string): Promise<Locale[]> {
  const scripts: Promise<string>[] = [];
  const errors: string[] = [];
  page.on('response', (res) => {
    if (/\.js(\?|$)/.test(res.url())) scripts.push(res.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(path, { waitUntil: 'networkidle' });
  const code = (await Promise.all(scripts)).join('\n');
  expect(errors).toEqual([]);
  return LOCALES.filter((l) => code.includes(DICTIONARIES[l].seo.catalogDescription));
}

test.describe('in the browser', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/v1/**', (route) => route.fulfill({ status: 401, json: {} }));
  });

  for (const [path, languages] of [
    ['/pl/login', ['pl']],
    ['/uk/c', ['uk']],
    ['/en/c', ['en']],
    // Client-only languages are built on the English texts.
    ['/de/c', ['en', 'de']],
    ['/tr/login', ['en', 'tr']],
    // The salon page of an unknown salon.
    ['/uk/b/no-such-salon', ['uk']],
    // The dashboard of a client-only language is in English.
    ['/de/app', ['en']],
  ] as const) {
    test(`${path} loads only ${languages.join(' and ')}`, async ({ page }) => {
      expect(await loaded(page, path)).toEqual(languages);
    });
  }

  test('the text stays on the screen while the language is still loading', async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = 0;
    await page.route(/\/_next\/static\/.*\.js/, async (route) => {
      const res = await route.fetch();
      const body = await res.text();
      if (body.includes(DICTIONARIES.de.seo.catalogDescription)) {
        held++;
        await gate;
      }
      await route.fulfill({ response: res, body });
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' && /hydrat/i.test(message.text())) errors.push(message.text());
    });
    await page.goto('/de/login', { waitUntil: 'commit' });
    const submit = page.getByRole('button', { name: DICTIONARIES.de.auth.signIn, exact: true });
    await expect(submit).toBeVisible();
    await expect.poll(() => held).toBeGreaterThan(0);
    await expect(submit).toBeVisible();
    release();
    await page.waitForLoadState('networkidle');
    await expect(submit).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    expect(errors).toEqual([]);
  });
});
