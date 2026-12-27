import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const url = useAuditPreview();
const r = pl.reviews;
const updatedAt = '2026-12-01T10:00:00.000Z';
const repliedAt = '2026-12-02T10:00:00.000Z';
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
for (const action of ['publish', 'delete', 'lost', 'reopen'] as const) {
  test(action + ' protects concurrent review replies', async ({ page }) => {
    await installAuditSession(page, 'owner');
    const remove = action === 'delete';
    const original = {
      id: 'a',
      customerName: 'Anna',
      staffName: 'Jan',
      serviceName: 'Broda',
      visitStartAt: updatedAt,
      rating: 5,
      text: 'Super',
      updatedAt,
      reply: remove ? 'Old' : null,
      repliedAt: remove ? repliedAt : null,
    };
    const latest = {
      ...original,
      text: 'Edited',
      updatedAt: '2026-12-03T10:00:00.000Z',
      reply: action === 'lost' ? 'Mine' : 'Colleague',
      repliedAt: '2026-12-04T10:00:00.000Z',
    };
    const writes: unknown[] = [];
    await page.route('**' + auditBase + '/reviews*', (route) =>
      route.fulfill({
        json: {
          enabled: true,
          count: 1,
          average: 5,
          stars: [0, 0, 0, 0, 1],
          staff: [],
          services: [],
          unanswered: remove || writes.length ? 0 : 1,
          nextBefore: null,
          items: [writes.length ? latest : original],
        },
      }),
    );
    await page.route('**' + auditBase + '/reviews/a/reply*', (route) => {
      const req = route.request();
      writes.push(
        req.method() === 'DELETE'
          ? Object.fromEntries(new URL(req.url()).searchParams)
          : req.postDataJSON(),
      );
      if (action === 'lost') return route.abort();
      if (writes.length === 1)
        return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
      return route.fulfill({
        json: {
          ...latest,
          reply: remove ? null : 'Mine',
          repliedAt: remove ? null : '2026-12-05T10:00:00.000Z',
        },
      });
    });
    await page.goto(url());
    await openBusinessMenu(page, r.open);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const save = button(remove ? r.replyRemove : r.replySave);
    const field = page.getByRole('textbox', { name: r.replyLabel });
    if (remove)
      await save.evaluate((el) => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
      });
    else {
      await button(r.reply).click();
      await field.fill('Mine');
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await page.setViewportSize({ width: 320, height: 400 });
      await expect(async () => {
        await save.scrollIntoViewIfNeeded();
        await expect(save).toBeInViewport({ ratio: 1, timeout: 500 });
      }).toPass({ timeout: 5000 });

      await save.click();
    }
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toEqual({
      expectedUpdatedAt: updatedAt,
      expectedRepliedAt: original.repliedAt,
      ...(remove ? {} : { text: 'Mine' }),
    });
    if (action === 'lost') {
      await expect(save).toBeEnabled();
      await save.click();
      await expect(page.getByText('Mine', { exact: true })).toBeVisible();
      expect(writes).toHaveLength(1);
      return;
    }
    await expect(page.getByText(r.replyConflict)).toBeVisible();
    await expect(page.getByText('Colleague', { exact: true })).toBeVisible();
    await expect(page.getByText('Edited', { exact: true })).toBeVisible();
    if (!remove) await expect(field).toHaveValue('Mine');
    expect(writes).toHaveLength(1);
    if (action === 'reopen') {
      await button(r.back).click();
      await openBusinessMenu(page, r.open);
      await expect(field).toHaveValue('Mine');
      await expect(page.getByText('Colleague', { exact: true })).toBeVisible();
      await button(r.replyCancel).click();
      await expect(field).toHaveCount(0);
      await expect(page.getByText('Colleague', { exact: true })).toBeVisible();
      expect(writes).toHaveLength(1);
      return;
    }
    await save.click();
    await expect(button(remove ? r.reply : r.replyChange)).toBeVisible();
    expect(writes[1]).toEqual({
      expectedUpdatedAt: latest.updatedAt,
      expectedRepliedAt: latest.repliedAt,
      ...(remove ? {} : { text: 'Mine' }),
    });
  });
}
