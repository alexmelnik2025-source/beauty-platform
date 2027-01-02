import { expect, test, type Page } from '@playwright/test';
import { pl } from '../lib/i18n/pl';
import { drawnWork, fitsScreen, shot, tappable } from './drawn-works';

/**
 * N94: the second step of the platform panel. The API is a stand-in here (the e2e server has no
 * platform administrator; the server's own checks are in apps/api/test/n94-panel-access.spec.ts),
 * the passkeys are real ones of Chromium's virtual authenticator.
 */
const w = pl.panelAccess;
const r = pl.adminReports;
const CODES = ['K7QF-2MNP-XH4T-9RBC', 'W3ZD-8VGS-LJ6Y-5AEK'];
const challenge = Buffer.from('n94-challenge-of-this-very-step').toString('base64url');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

interface Panel {
  state: 'setup' | 'locked' | 'open';
  passkey: string | null;
  app: boolean;
  /** The next decision asks for the second step again. */
  confirm: boolean;
  /** Calls to the panel's own data, everything except the second step. */
  data: string[];
  checks: unknown[];
  decisions: unknown[];
}

/** What the browser signed: the kind of the step and the challenge it answers. */
function signed(credential: { response: { clientDataJSON: string } }) {
  const { type, challenge: answered } = JSON.parse(
    Buffer.from(credential.response.clientDataJSON, 'base64url').toString(),
  );
  return { type, answered };
}

async function mockPanel(page: Page, start: Partial<Panel> = {}): Promise<Panel> {
  const panel: Panel = {
    state: 'setup',
    passkey: null,
    app: false,
    confirm: false,
    data: [],
    checks: [],
    decisions: [],
    ...start,
  };
  const view = () => ({
    state: panel.state,
    methods: { passkey: panel.passkey !== null, app: panel.app },
    expiresAt: panel.state === 'open' ? '2027-01-12T22:00:00Z' : null,
    passkeys:
      panel.state === 'open' && panel.passkey
        ? [{ id: 'key', name: 'iPhone', createdAt: '2027-01-12T10:00:00Z', lastUsedAt: null }]
        : [],
    backupCodesLeft: panel.state === 'open' ? 2 : null,
  });
  const report = {
    id: 'case',
    kind: 'photo',
    status: 'open',
    updatedAt: '2027-01-12T09:00:00Z',
    salonName: 'Studio NZ',
    city: 'Warszawa',
    photoUrl: '/v1/public/photos/p1',
    rating: null,
    text: null,
    count: 2,
    reports: [
      { reason: 'no_consent', text: 'To ja', createdAt: '2027-01-11T09:00:00Z', by: 'client' },
      { reason: 'not_own', text: null, createdAt: '2027-01-12T09:00:00Z', by: 'salon' },
    ],
    reason: null as string | null,
    note: null as string | null,
    notified: true,
    answerUntil: null as string | null,
    answer: null,
  };
  const refuse = (code: string, status = 403) => ({ status, json: { error: { code } } });
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/v1/', '');
    const body = request.method() === 'GET' ? undefined : request.postDataJSON();
    const reply = (json: unknown, status = 200) => route.fulfill({ status, json });
    switch (path) {
      case 'auth/refresh':
        return reply({ accessToken: 'panel' });
      // An administrator without a salon of their own.
      case 'me':
        return reply({
          user: { id: 'u', name: 'Jan', email: 'jan@example.com', locale: 'pl' },
          organizations: [],
          isPlatformAdmin: true,
        });
      case 'admin/access':
        return reply(view());
      case 'admin/access/passkeys/options':
        return reply({
          challenge,
          rp: { id: 'localhost', name: 'VIBNI' },
          user: { id: 'dQ', name: 'jan@example.com', displayName: 'Jan' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
          authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
          attestation: 'none',
        });
      case 'admin/access/passkeys':
        panel.checks.push(signed(body.response));
        panel.passkey = body.response.id;
        panel.state = 'open';
        return reply({ backupCodes: CODES }, 201);
      case 'admin/access/check/options':
        return reply({
          challenge,
          rpId: 'localhost',
          allowCredentials: [{ id: panel.passkey, type: 'public-key' }],
          userVerification: 'required',
        });
      case 'admin/access/check':
        panel.checks.push(body.passkey ? signed(body.passkey) : body);
        if (body.code === '000000') return route.fulfill(refuse('PANEL_WRONG_CODE', 400));
        panel.state = 'open';
        panel.confirm = false;
        return reply(view());
      case 'public/photos/p1':
        return route.fulfill({ contentType: 'image/svg+xml', body: drawnWork(1) });
    }
    if (!path.startsWith('admin/')) return reply({ items: [] });
    panel.data.push(`${request.method()} ${path}`);
    if (panel.state !== 'open') return route.fulfill(refuse('PANEL_LOCKED'));
    if (path === 'admin/reports/case/decision') {
      if (panel.confirm) return route.fulfill(refuse('PANEL_CONFIRM'));
      panel.decisions.push(body);
      Object.assign(report, {
        status: body.hide ? 'hidden' : 'kept',
        reason: body.reason ?? null,
        note: body.note ?? null,
        answerUntil: '2027-01-26T09:00:00Z',
      });
      return reply(report);
    }
    return reply(path === 'admin/reports' ? { items: [report], next: null } : []);
  });
  return panel;
}

/** Face ID of the phone: confirms by itself, or refuses. */
async function authenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return {
    agrees: (isUserVerified: boolean) =>
      cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified }),
  };
}

for (const { width, text } of [
  { width: 390, text: 100 },
  { width: 320, text: 130 },
])
  test.describe(`N94 ${width}px, text ${text}%`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true });
    const look = async (page: Page) => {
      if (text !== 100)
        await page.addStyleTag({ content: `* { -webkit-text-size-adjust: ${text}% !important }` });
    };

    test('nothing opens before the second step is set up with a passkey', async ({ page }) => {
      const panel = await mockPanel(page);
      await authenticator(page);
      await page.goto('/pl/app/admin/reports');
      await expect(page.getByRole('heading', { name: w.setupTitle })).toBeVisible();
      await look(page);
      await tappable(button(page, w.addPasskey), button(page, w.addApp));
      await fitsScreen(page);
      await shot(page, `n94-setup-${width}`);
      await expect(page.getByText('Studio NZ')).toHaveCount(0);
      expect(panel.data).toEqual([]);

      await button(page, w.addPasskey).click();
      await expect(page.getByRole('heading', { name: w.backupTitle })).toBeVisible();
      for (const code of CODES) await expect(page.getByText(code)).toBeVisible();
      await fitsScreen(page);
      await shot(page, `n94-backup-codes-${width}`);
      expect(panel.checks).toEqual([{ type: 'webauthn.create', answered: challenge }]);
      expect(panel.data).toEqual([]);
      await button(page, w.saved).click();
      await expect(page.getByText('Studio NZ')).toBeVisible();
      await expect(page.getByText(CODES[0]!)).toHaveCount(0);
      await page.reload();
      await expect(page.getByText('Studio NZ')).toBeVisible();
      await expect(page.getByText(CODES[0]!)).toHaveCount(0);
    });

    test('a locked panel opens with the passkey, a code or a backup code', async ({ page }) => {
      const panel = await mockPanel(page, { app: true });
      const face = await authenticator(page);
      await page.goto('/pl/app/admin/reports');
      await button(page, w.addPasskey).click();
      await button(page, w.saved).click();
      await expect(page.getByText('Studio NZ')).toBeVisible();

      const lock = async () => {
        panel.state = 'locked';
        panel.data.length = 0;
        panel.checks.length = 0;
        await page.reload();
        await expect(page.getByRole('heading', { name: w.lockedTitle })).toBeVisible();
      };
      await lock();
      await look(page);
      await tappable(button(page, w.usePasskey), button(page, w.open));
      await fitsScreen(page);
      await shot(page, `n94-locked-${width}`);
      const code = page.getByLabel(w.appCode, { exact: true });
      await code.fill('12');
      await button(page, w.open).click();
      await expect(code).toHaveAccessibleDescription(new RegExp(w.codeInvalid));
      await code.fill('000000');
      await button(page, w.open).click();
      await expect(code).toHaveAttribute('aria-invalid', 'true');
      await expect(code).toHaveAccessibleDescription(new RegExp(pl.errors.PANEL_WRONG_CODE));
      expect(panel.data).toEqual([]);
      await face.agrees(false);
      await button(page, w.usePasskey).click();
      await expect(button(page, w.usePasskey)).toHaveAccessibleDescription(
        new RegExp(w.passkeyFailed),
      );
      await fitsScreen(page);
      await shot(page, `n94-refused-${width}`);
      expect(panel.data).toEqual([]);
      await face.agrees(true);
      await button(page, w.usePasskey).click();
      await expect(page.getByText('Studio NZ')).toBeVisible();
      expect(panel.checks.at(-1)).toEqual({ type: 'webauthn.get', answered: challenge });

      await lock();
      await button(page, w.useBackup).click();
      const backup = page.getByLabel(w.backupCode, { exact: true });
      await backup.fill('K7QF');
      await button(page, w.open).click();
      await expect(backup).toHaveAccessibleDescription(new RegExp(w.backupInvalid));
      await backup.fill(CODES[0]!);
      await button(page, w.open).click();
      await expect(page.getByText('Studio NZ')).toBeVisible();
      expect(panel.checks.at(-1)).toEqual({ backupCode: CODES[0] });
    });

    test('N97: hiding content asks for the second step again and is sent once', async ({
      page,
    }) => {
      const panel = await mockPanel(page, { app: true });
      await authenticator(page);
      await page.goto('/pl/app/admin/reports');
      await button(page, w.addPasskey).click();
      await button(page, w.saved).click();
      await look(page);
      const note = page.getByRole('textbox', { name: r.note });
      await note.fill('Osoba na zdjęciu nie dała zgody');
      await fitsScreen(page);
      await shot(page, `n97-panel-case-${width}`);

      panel.confirm = true;
      await button(page, r.hide).click();
      const sheet = page.getByRole('dialog', { name: w.confirmTitle });
      await expect(sheet).toBeVisible();
      await fitsScreen(page);
      await shot(page, `n94-confirm-again-${width}`);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(page.getByText(pl.errors.PANEL_CONFIRM)).toBeVisible();
      await expect(note).toHaveValue('Osoba na zdjęciu nie dała zgody');
      expect(panel.decisions).toEqual([]);

      await button(page, r.hide).click();
      await sheet.getByRole('button', { name: w.usePasskey, exact: true }).click();
      await expect(page.getByText(r.status.hidden, { exact: true })).toBeVisible();
      await expect(sheet).toHaveCount(0);
      expect(panel.decisions).toEqual([
        {
          seen: '2027-01-12T09:00:00Z',
          hide: true,
          reason: 'no_consent',
          note: 'Osoba na zdjęciu nie dała zgody',
        },
      ]);
      await fitsScreen(page);
      await shot(page, `n97-panel-hidden-${width}`);
    });
  });
