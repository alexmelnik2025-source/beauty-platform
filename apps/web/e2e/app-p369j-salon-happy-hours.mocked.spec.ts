import { expect, test } from '@playwright/test';
import { shortWeekday } from '../../mobile-business/src/happyHours';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
  useAuditPreview,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

test('owner retries an overlapping promotion and removes only that slot after a concurrent edit', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const h = pl.happyHours;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const monday = shortWeekday(1, 'pl');
  const morning = {
    kind: 'hours',
    lastMinuteHours: null,
    weekdays: [1],
    start: '09:00',
    end: '11:00',
    discountPercent: 15,
    staffIds: [],
    serviceIds: [],
  };
  const draft = {
    weekdays: [1],
    start: '10:30',
    end: '12:00',
    discountPercent: 25,
    staffIds: [],
    serviceIds: [],
  };
  const added = { ...draft, kind: 'hours', lastMinuteHours: null };
  const edited = { ...morning, discountPercent: 20 };
  let rules = [{ ...morning, id: 'initial' }];
  const writes: unknown[] = [];
  await page.route('**' + auditBase + '/happy-hours', (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { rules } });
    expect(request.method()).toBe('PUT');
    writes.push(request.postDataJSON());
    switch (writes.length) {
      case 1:
        return route.abort('connectionreset');
      case 2:
        rules = [
          { ...morning, id: 'early' },
          { ...added, id: 'late' },
        ];
        break;
      case 3:
        // Another device changed the first discount and reordered the list before deletion.
        rules = [
          { ...added, id: 'late-v2' },
          { ...edited, id: 'early-v2' },
        ];
        return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
      case 4:
        rules = [{ ...edited, id: 'remaining' }];
        break;
      default:
        throw new Error('Unexpected promotion write');
    }
    return route.fulfill({ json: { rules } });
  });

  await page.goto(preview());
  await openBusinessMenu(page, h.open);
  const early = page.getByText(monday + ' · 09:00–11:00', { exact: true });
  const lateSummary = monday + ' · 10:30–12:00';
  const late = page.getByText(lateSummary, { exact: true });
  await scaleAuditText(page, early);
  await expectAuditTextFits(early);
  await button(h.add).click();
  await button(h.scheduled).click();
  const day = page
    .getByRole('group', { name: h.days })
    .getByRole('button', { name: monday, exact: true });
  await day.click();
  await field(h.start).fill(draft.start);
  await field(h.end).fill(draft.end);
  await field(h.percent).fill('25');
  await button(h.save).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  await expect(field(h.start)).toHaveValue(draft.start);
  await expect(field(h.end)).toHaveValue(draft.end);
  await expect(field(h.percent)).toHaveValue('25');
  await expect(late).toHaveCount(0);
  const create = { expectedRuleIds: ['initial'], rules: [morning, draft] };
  expect(writes).toEqual([create]);

  await button(h.save).click();
  await expect(page.getByRole('status')).toHaveText(h.saved);
  expect(writes).toEqual([create, create]);
  await expectAuditTextFits(early);
  await expectAuditTextFits(late);
  const remove = button(fill(h.removeOne, { what: lateSummary }));
  await remove.click();
  await expectAuditTextFits(page.getByText(h.removeAsk, { exact: true }));
  await button(h.removeYes).click();
  await expect(page.getByRole('alert')).toHaveText(pl.rights.changedMeanwhile);
  await expectAuditTextFits(page.getByRole('alert'));
  await expect(button(h.removeYes)).toHaveCount(0);
  await expect(page.getByText('−20%', { exact: true })).toBeVisible();
  await expect(late).toBeVisible();
  expect(writes).toHaveLength(3);
  expect(writes[2]).toEqual({ expectedRuleIds: ['early', 'late'], rules: [morning] });

  await remove.click();
  await button(h.removeYes).evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
  await expect(page.getByRole('status')).toHaveText(h.removed);
  expect(writes).toHaveLength(4);
  expect(writes[3]).toEqual({ expectedRuleIds: ['late-v2', 'early-v2'], rules: [edited] });
  await expect(late).toHaveCount(0);
  await expect(page.getByText('−25%', { exact: true })).toHaveCount(0);
  await expectAuditTextFits(early);
  await expectAuditTextFits(page.getByText('−20%', { exact: true }));
});
