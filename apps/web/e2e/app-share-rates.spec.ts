import { expect, test, type Page } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

/** One percent for several specialists from the sheet of one of them. */

const url = useAuditPreview();
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });

type Row = {
  staffId: string;
  displayName: string;
  active: boolean;
  commissionPercent: number | null;
  productCommissionPercent: number;
  ratePlan?: object;
  monthServicesGrosze?: number;
};
type Body = { rule: Partial<Row>; staff: { staffId: string; before: object }[] };

const ratePlan = {
  wholeMonth: true,
  steps: [
    { fromGrosze: 0, percent: 45 },
    { fromGrosze: 1300000, percent: 47 },
    { fromGrosze: 1600000, percent: 50 },
  ],
};
const person = (staffId: string, displayName: string, more: Partial<Row> = {}): Row => ({
  staffId,
  displayName,
  active: true,
  commissionPercent: null,
  productCommissionPercent: 0,
  ...more,
});
const team = () => [
  person('alexandr', 'Alexandr', { commissionPercent: 45, productCommissionPercent: 10 }),
  person('ilian', 'Ilian', { commissionPercent: 45, ratePlan, monthServicesGrosze: 0 }),
  person('ilya', 'Ilya'),
  person('nazar', 'Nazar'),
];

/** A salon that keeps the rates; `answer` may fail the next save. */
async function open(page: Page, rows: Row[], role: 'owner' | 'manager' = 'owner') {
  const state = {
    rows,
    writes: [] as Body[],
    answer: undefined as undefined | ((apply: () => void) => object | 'abort'),
  };
  await installAuditSession(page, role);
  for (const name of ['members', 'invitations'])
    await page.route('**/v1/organizations/org/' + name, (r) => r.fulfill({ json: [] }));
  await page.route('**' + auditBase + '/staff', (r) =>
    r.fulfill({
      json: state.rows.map((row, sortOrder) => ({
        id: row.staffId,
        locationId: 'loc',
        userId: null,
        displayName: row.displayName,
        active: row.active,
        languages: ['pl'],
        serviceIds: [],
        sortOrder,
        version: 1,
        photoUrl: null,
      })),
    }),
  );
  await page.route('**' + auditBase + '/reports/rate-steps', (r) =>
    r.fulfill({ json: { staff: state.rows } }),
  );
  await page.route('**' + auditBase + '/reports/commissions', (r) => {
    expect(r.request().method()).toBe('PATCH');
    const body = r.request().postDataJSON() as Body;
    state.writes.push(body);
    const apply = () => {
      const ids = body.staff.map((s) => s.staffId);
      state.rows = state.rows.map((row) => {
        if (!ids.includes(row.staffId)) return row;
        const { ratePlan: old, ...rest } = row;
        const kept = 'productCommissionPercent' in body.rule && old ? { ratePlan: old } : {};
        const first = 'ratePlan' in body.rule ? { commissionPercent: 45 } : {};
        return { ...rest, ...kept, ...first, ...body.rule };
      });
    };
    const answer = state.answer?.(apply);
    state.answer = undefined;
    if (answer === 'abort') return r.abort();
    if (answer) return r.fulfill(answer);
    apply();
    return r.fulfill({ json: { staff: state.rows } });
  });
  await page.goto(url());
  await openBusinessMenu(page, 'Zespół i grafik');
  return state;
}
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const chip = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });
const refusal = (status: number, code: string) => ({
  status,
  json: { error: { code, message: code } },
});

test('copies the saved steps to chosen specialists and shows the team at once', async ({
  page,
}) => {
  const state = await open(page, team());
  await button(page, 'Ilian').click();
  await button(page, 'Z usług 45–50%').click();
  // The way to count is one row; tapping it shows both.
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(page.getByText(/8\s?000 zł/)).toBeVisible();
  await button(page, 'Nowy procent naliczaj od całego obrotu').click();
  await expect(page.getByRole('radio')).toHaveCount(2);
  await page.getByRole('radio', { name: /Od całego obrotu/ }).click();
  await expect(page.getByRole('radio')).toHaveCount(0);

  await expect(page.getByRole('checkbox')).toHaveCount(4);
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(chip(page, 'Ilian')).toHaveCount(0);
  await expect(button(page, 'Zapisz')).toBeDisabled();
  await expect(page.getByTestId('rate-notes')).toHaveCount(0);

  await chip(page, 'Ilya').click();
  await expect(button(page, 'Zapisz dla 2 specjalistów')).toBeEnabled();
  await chip(page, 'Alexandr').click();
  await expect(page.getByTestId('rate-notes')).toHaveText(
    'Alexandr: było 45%, będzie 45–50%' +
      'Ilya: procent jeszcze nieustawiony' +
      'Procent z kosmetyków się nie zmieni.',
  );
  const save = button(page, 'Zapisz dla 3 specjalistów');
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();

  await expect(page.getByRole('status')).toHaveText('✓ Zasada ustawiona dla 3 specjalistów');
  await expect(page.getByRole('heading', { name: 'Zespół', exact: true })).toBeVisible();
  await expect(page.getByText('usługi 45–50% · kosmetyki 10%')).toHaveCount(1);
  await expect(page.getByText('usługi 45–50% · kosmetyki 0%')).toHaveCount(2);
  await expect(page.getByText('nie ustawiono prowizji')).toHaveCount(1);
  expect(state.writes).toEqual([
    {
      rule: { ratePlan },
      staff: [
        { staffId: 'ilian', before: { ratePlan } },
        { staffId: 'alexandr', before: { commissionPercent: 45 } },
        { staffId: 'ilya', before: { commissionPercent: null } },
      ],
    },
  ]);
});

test('sets one cosmetics percent for everybody and leaves the services alone', async ({ page }) => {
  const state = await open(page, team());
  await button(page, 'Alexandr').click();
  await button(page, 'Z kosmetyków 10%').click();
  await expect(page.getByText('Procent z kosmetyków: Alexandr')).toBeVisible();
  await expect(page.getByLabel('Z usług %')).toHaveCount(0);
  const all = chip(page, 'Wszystkim');
  await all.click();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(4);
  await all.click();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await all.click();
  await chip(page, 'Nazar').click();
  await expect(all).not.toBeChecked();
  await expect(button(page, 'Zapisz dla 3 specjalistów')).toBeVisible();
  await chip(page, 'Nazar').click();
  await expect(all).toBeChecked();

  const field = page.getByLabel('Z kosmetyków %');
  await field.fill('200');
  await button(page, 'Zapisz dla 4 specjalistów').click();
  await expect(page.getByText(/Wpisz procent od 0 do 100/)).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await field.fill('12,5');
  await expect(page.getByTestId('rate-notes')).toHaveText(
    'Ilian: było 0%, będzie 12,5%' +
      'Ilya: było 0%, będzie 12,5%' +
      'Nazar: było 0%, będzie 12,5%' +
      'Procent z usług się nie zmieni.',
  );
  await button(page, 'Zapisz dla 4 specjalistów').click();
  await expect(page.getByRole('status')).toHaveText('✓ Zasada ustawiona dla 4 specjalistów');
  await expect(page.getByText('usługi 45–50% · kosmetyki 12,5%')).toHaveCount(1);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0]).toEqual({
    rule: { productCommissionPercent: 12.5 },
    staff: ['alexandr', 'ilian', 'ilya', 'nazar'].map((staffId) => ({
      staffId,
      before: { productCommissionPercent: staffId === 'alexandr' ? 10 : 0 },
    })),
  });
});

test('an empty services percent is never copied over others', async ({ page }) => {
  const state = await open(page, team());
  await button(page, 'Ilya').click();
  await button(page, 'Z usług —').click();
  await expect(button(page, 'Zapisz')).toBeDisabled();
  await chip(page, 'Alexandr').click();
  await button(page, 'Zapisz dla 2 specjalistów').click();
  await expect(page.getByText(/Wpisz procent od 0 do 100/)).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

test('a failure keeps the form; an applied save with a lost answer is not sent twice', async ({
  page,
}) => {
  const state = await open(page, team());
  await button(page, 'Alexandr').click();
  await button(page, 'Z usług 45%').click();
  const field = page.getByLabel('Z usług %');
  await field.fill('50');
  await chip(page, 'Nazar').click();
  const save = button(page, 'Zapisz dla 2 specjalistów');
  state.answer = () => refusal(503, 'UNAVAILABLE');
  await save.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(field).toHaveValue('50');
  await expect(chip(page, 'Nazar')).toBeChecked();
  await expect(save).toBeEnabled();

  state.answer = (apply) => {
    apply();
    return 'abort';
  };
  await save.click();
  await expect(page.getByRole('status')).toHaveText('✓ Zasada ustawiona dla 2 specjalistów');
  await expect(page.getByText('usługi 50% · kosmetyki 10%')).toBeVisible();
  await expect(page.getByText('usługi 50% · kosmetyki 0%')).toBeVisible();
  expect(state.writes).toHaveLength(2);
});

test('a rate changed meanwhile is shown before it can be replaced', async ({ page }) => {
  const state = await open(page, team());
  await button(page, 'Alexandr').click();
  await button(page, 'Z usług 45%').click();
  await page.getByLabel('Z usług %').fill('50');
  await chip(page, 'Nazar').click();
  await chip(page, 'Ilya').click();
  const newer = (id: string, commissionPercent: number) => {
    state.rows = state.rows.map((row) =>
      row.staffId === id ? { ...row, commissionPercent } : row,
    );
  };
  state.answer = () => {
    newer('nazar', 30);
    newer('alexandr', 41);
    return refusal(409, 'COMMISSION_CHANGED');
  };
  await button(page, 'Zapisz dla 3 specjalistów').click();
  await expect(page.getByRole('alert')).toContainText('Nic nie zapisano');
  const notes = page.getByTestId('rate-notes');
  await expect(notes).toContainText('Alexandr: było 41%, będzie 50%');
  await expect(notes).toContainText('Nazar: było 30%, będzie 50%');
  await expect(page.getByLabel('Z usług %')).toHaveValue('50');

  // Archived meanwhile: no longer offered, the others stay chosen.
  state.answer = () => {
    state.rows = state.rows.map((row) =>
      row.staffId === 'ilya' ? { ...row, active: false } : row,
    );
    return refusal(409, 'STAFF_INACTIVE');
  };
  await button(page, 'Zapisz dla 3 specjalistów').click();
  await expect(page.getByRole('alert')).toContainText('skład zespołu');
  await expect(chip(page, 'Ilya')).toHaveCount(0);
  await button(page, 'Zapisz dla 2 specjalistów').click();
  await expect(page.getByRole('status')).toBeVisible();
  expect(state.writes.at(-1)).toEqual({
    rule: { commissionPercent: 50 },
    staff: [
      { staffId: 'alexandr', before: { commissionPercent: 41 } },
      { staffId: 'nazar', before: { commissionPercent: 30 } },
    ],
  });
});

test('many specialists wrap and scroll while the button stays above the keyboard', async ({
  page,
}) => {
  const crowd = Array.from({ length: 30 }, (_, i) => person('p' + i, 'Specjalista ' + (i + 1)));
  await open(page, [...team(), ...crowd, person('old', 'Dawny', { active: false })]);
  await button(page, 'Ilian').click();
  await button(page, 'Z usług 45–50%').click();
  await expect(chip(page, 'Dawny')).toHaveCount(0);
  // The preview's keyboard takes the lower part of the window.
  await page.getByLabel('Z usług % 3').focus();
  await page.setViewportSize({ width: 390, height: 500 });
  await expect(button(page, 'Zapisz')).toBeInViewport({ ratio: 1 });
  await chip(page, 'Specjalista 30').click();
  await expect(chip(page, 'Specjalista 30')).toBeInViewport({ ratio: 1 });
  await chip(page, 'Wszystkim').click();
  await expect(button(page, 'Zapisz dla 34 specjalistów')).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('nobody else is offered to a lone specialist', async ({ page }) => {
  await open(page, [team()[0]!, person('old', 'Dawny', { active: false })]);
  await button(page, 'Alexandr').click();
  await button(page, 'Z usług 45%').click();
  await expect(page.getByText('Komu jeszcze ustawić')).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
});

test('a manager sees the rates without a way to set them', async ({ page }) => {
  await open(page, team(), 'manager');
  await button(page, 'Ilian').click();
  await expect(page.getByText('45–50%')).toBeVisible();
  await expect(button(page, 'Z usług 45–50%')).toHaveCount(0);
});
