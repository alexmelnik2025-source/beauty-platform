import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
test.use({
  viewport: { width: 320, height: 740 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});

test('staff languages keep the choice and show a local offline error at 200%', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const staff = {
    id: 'staff',
    displayName: 'Anna',
    active: true,
    sortOrder: 0,
    languages: [],
    serviceIds: [],
    specialties: [],
  };
  const org = '/v1/organizations/org';
  for (const path of ['/members', '/staff-categories', '/invitations']) {
    await page.route('**' + org + path, (r) => r.fulfill({ json: [] }));
  }
  await page.route('**' + auditBase + '/reports/commissions', (r) =>
    r.fulfill({ json: { staff: [] } }),
  );
  await page.route('**' + auditBase + '/staff', (r) => r.fulfill({ json: [staff] }));
  const attempts: unknown[] = [];
  await page.route('**' + auditBase + '/staff/staff/languages', (r) => {
    attempts.push(r.request().postDataJSON());
    return attempts.length === 1
      ? r.abort('internetdisconnected')
      : r.fulfill({ json: { ...staff, languages: ['uk'] } });
  });
  await openAuditSalon(page, url());
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).tap();
  await button(pl.businessMenu.teamAndHours).tap();
  await button(staff.displayName).tap();
  const label = staff.displayName + ' · ' + pl.team.languages;
  await button(label).tap();
  const option = page.getByRole('checkbox', { name: 'UA · Українська' });
  await expectAuditTextFits(option);
  await option.tap();
  const group = page.getByRole('group', { name: pl.team.languages });
  await group.getByRole('button', { name: pl.profile.save }).tap();
  const error = group.getByRole('alert');
  await expect(error).toHaveText('! ' + pl.offline.title);
  await expectAuditTextFits(error);
  await expect(option).toBeChecked();
  await group.getByRole('button', { name: pl.profile.save }).tap();
  await expect(button(label + ' · Mówi: ukraiński')).toContainText('UA');
  expect(attempts).toEqual([{ languages: ['uk'] }, { languages: ['uk'] }]);
});
