import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { statementLabels } from '../../mobile-business/src/screens/myStatementLabels';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { analysis } from './my-analysis-fixture';

const preview = useAuditPreview();
test.use({ locale: 'pl-PL', isMobile: true, viewport: { width: 320, height: 740 } });

test('editing a failed goal shows only the current field error at 320px and 200%', async ({
  page,
}) => {
  const w = DICTIONARIES.pl.analysis;
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
  await page.route('**' + auditBase + '/my-analysis', (route) =>
    route.fulfill({ json: { ...analysis, goal: { amountGrosze: 999999999, version: 1 } } }),
  );
  await page.goto(preview());
  await openBusinessMenu(page, w.open);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const edit = page.getByRole('button', { name: w.goal.edit, exact: true });
  await expect(edit).toBeVisible();
  const box = await edit.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  const goal = page.getByText(/^Cel 9/);
  await expectAuditTextFits(goal);
  await page.route('**' + auditBase + '/my-analysis/goal', (route) =>
    route.fulfill({ status: 500, json: {} }),
  );
  await edit.click();
  const field = page.getByRole('textbox', { name: w.goal.title });
  const save = page.getByRole('button', { name: w.goal.save, exact: true });
  await save.click();
  await expect(page.getByRole('alert')).toHaveText(DICTIONARIES.pl.error.generic);
  await field.fill('0');
  await save.click();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expectAuditTextFits(page.getByRole('alert'));
});

test('the statement retry names the section and restores an empty month at 200%', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const labels = statementLabels.pl;
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
  await page.route(
    '**' + auditBase + '/my-statement?*',
    (route) => route.fulfill({ status: 500, json: {} }),
    { times: 1 },
  );
  await page.goto(preview());
  await openBusinessMenu(page, t.reports.open);
  await page.getByTestId('report-open-team').click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const card = page.getByRole('heading', { name: labels.title, exact: true }).locator('..');
  const retry = card.getByRole('button', { name: labels.title + ', ' + t.retry, exact: true });
  await expect(retry).toBeVisible();
  await expectAuditTextFits(card);
  await retry.click();
  await expect(card.getByRole('status')).toHaveText(labels.empty);
  await expectAuditTextFits(card);
});
