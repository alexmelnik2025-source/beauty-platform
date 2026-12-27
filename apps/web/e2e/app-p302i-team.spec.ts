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

test('the collapsed access button describes the pending invitation at double text size', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const reply = (path: string, json: unknown) =>
    page.route('**' + path, (r) => r.fulfill({ json }));
  const org = '/v1/organizations/org';
  await reply(org + '/members', []);
  await reply(org + '/invitations', [
    {
      id: 'invite',
      status: 'pending',
      role: 'staff',
      staffMemberId: 'staff',
      locationIds: ['loc'],
      email: 'anna@example.org',
      expiresAt: '2035-01-01T00:00:00Z',
    },
  ]);
  await reply(auditBase + '/reports/commissions', { staff: [] });
  await reply(auditBase + '/staff', [
    {
      id: 'staff',
      displayName: 'Anna',
      sortOrder: 0,
      active: true,
      languages: [],
      serviceIds: [],
      specialties: [],
    },
  ]);
  await reply(auditBase + '/photos/portfolio/staff', []);
  await openAuditSalon(page, url());
  const more = page.getByRole('tab', { name: pl.navigation.more, exact: true });
  const size = () =>
    more.getByText(pl.navigation.more).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await more.tap();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button(pl.businessMenu.teamAndHours).tap();
  await button('Anna').tap();
  const access = button(pl.team.access);
  await expect(access).toContainText(pl.team.invited);
  await expectAuditTextFits(access);
  const box = await access.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await expect(access).toHaveAccessibleDescription(pl.team.invited);
});
