import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 320, height: 800 } });

test('search, edit a note and reopen the saved card after a slow response', async ({ page }) => {
  const client = {
    id: 'anna',
    name: 'Anna Test',
    phone: '+48600100200',
    locale: 'en',
    version: 1,
    tags: ['VIP'],
    note: 'Short',
    visits: [],
    summary: {},
    products: { purchases: [], totals: [] },
  };
  const data: Record<string, unknown> = {
    refresh: { accessToken: 'test' },
    me: { user: { name: 'Owner' }, organizations: [{ id: 'org', name: 'Salon' }] },
    permissions: {
      me: {
        role: 'owner',
        permissions: { frontDesk: true, viewClientContacts: true, viewClientNotes: true },
      },
    },
    locations: [{ id: 'salon', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' }],
    tags: { tags: [] },
    segments: {},
  };
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writes: unknown[] = [];
  await page.route('**/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const key = url.pathname.split('/').pop()!;
    if (key === 'customers') {
      return route.fulfill({ json: url.searchParams.get('search') === 'Anna' ? [client] : [] });
    }
    if (url.pathname.endsWith('/customers/anna')) {
      if (req.method() === 'PATCH') {
        const body = req.postDataJSON();
        writes.push(body);
        if (writes.length === 1)
          return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } });
        await pending;
        client.note = body.note;
        client.version++;
      }
      return route.fulfill({ json: client });
    }
    return key in data
      ? route.fulfill({ json: data[key] })
      : route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/en/app/clients');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await page.getByRole('searchbox').fill('Anna');
  const row = page.locator('.list-row').filter({ hasText: client.name });
  await row.click();
  const dialog = page.getByRole('dialog');
  const note = dialog.locator('textarea');
  await expect(note).toHaveValue('Short');
  await note.fill('Short, no clippers');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(dialog.locator('#client-save-error')).toBeVisible();
  await expect(note).toBeEditable();
  await expect(note).toHaveValue('Short, no clippers');
  await note.fill('No clippers');
  await save.click();
  try {
    await expect
      .poll(() => writes)
      .toEqual([
        expect.objectContaining({ version: 1, note: 'Short, no clippers', tags: ['VIP'] }),
        expect.objectContaining({ version: 1, note: 'No clippers', tags: ['VIP'] }),
      ]);
    // The card closes on success. Any edits accepted after submission would be lost.
    await expect(note).toBeDisabled({ timeout: 2000 });
  } finally {
    release();
  }
  await expect(dialog).toHaveCount(0);
  await row.click();
  await expect(note).toHaveValue('No clippers');
});
