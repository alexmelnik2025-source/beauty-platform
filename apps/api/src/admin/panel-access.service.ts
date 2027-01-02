import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { AppException, notFound } from '../common/app-exception';
import { AuditService } from '../common/audit.service';
import { hashToken } from '../common/crypto';
import { RateLimiterService } from '../common/rate-limiter.service';
import type { AuthContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { Sealer } from '../shop/integrations/secret-box';
import { CONFIRMED_FOR_MS } from './platform-admin.guard';
import { appUrl, base32, newAppSecret, stepOfCode } from './totp';

const MINUTE = 60_000;
export const PANEL_SESSION_MS = 12 * 60 * MINUTE;
export const MAX_FAILED = 5;
export const LOCKED_MS = 15 * MINUTE;
const CHALLENGE_MS = 5 * MINUTE;
const APP_SETUP_MS = 15 * MINUTE;
const BACKUP_CODES = 2;
const MAX_PASSKEYS = 10;

type Purpose = 'passkey_setup' | 'passkey_check' | 'app_setup';
type Tx = Prisma.TransactionClient;
export type Proof =
  { code: string } | { backupCode: string } | { passkey: AuthenticationResponseJSON };

export interface PanelState {
  /** setup = no second step yet; locked = it has to be made; open = the panel works. */
  state: 'setup' | 'locked' | 'open';
  methods: { passkey: boolean; app: boolean };
  expiresAt: string | null;
  /** Only while the panel is open. */
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
  backupCodesLeft: number | null;
}

const wrong = () =>
  new AppException(HttpStatus.FORBIDDEN, 'PANEL_WRONG_CODE', 'The second step was not accepted');
const again = () =>
  new AppException(HttpStatus.CONFLICT, 'PANEL_STEP_EXPIRED', 'Start this step again');

/** N94: the second step of platform administrators. Nothing here opens by the sign-in alone. */
@Injectable()
export class PanelAccessService {
  private readonly sealer: Sealer;
  private readonly rpID: string;
  private readonly origin: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiterService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.sealer = new Sealer(config, 'panel-second-step-v1');
    const web = new URL(config.APP_WEB_URL);
    this.rpID = web.hostname;
    this.origin = web.origin;
  }

  async state({ userId, sessionId }: AuthContext): Promise<PanelState> {
    const [access, session] = await Promise.all([
      this.prisma.panelAccess.findUnique({
        where: { userId },
        include: {
          passkeys: { orderBy: { createdAt: 'asc' } },
          _count: { select: { backupCodes: true } },
        },
      }),
      this.prisma.panelSession.findFirst({ where: { sessionId, expiresAt: { gt: new Date() } } }),
    ]);
    const methods = { passkey: !!access?.passkeys.length, app: !!access?.appSecret };
    const closed = { methods, expiresAt: null, passkeys: [], backupCodesLeft: null };
    if (!methods.passkey && !methods.app) return { state: 'setup', ...closed };
    if (!session) return { state: 'locked', ...closed };
    return {
      state: 'open',
      methods,
      expiresAt: session.expiresAt.toISOString(),
      passkeys: access!.passkeys.map(({ id, name, createdAt, lastUsedAt }) => ({
        id,
        name,
        createdAt: createdAt.toISOString(),
        lastUsedAt: lastUsedAt?.toISOString() ?? null,
      })),
      backupCodesLeft: access!._count.backupCodes,
    };
  }

  // ── Setting up ────────────────────────────────────────

  async startApp(auth: AuthContext): Promise<{ secret: string; url: string }> {
    await this.maySetUp(auth);
    const secret = newAppSecret();
    await this.remember(auth, 'app_setup', this.sealer.seal(secret), APP_SETUP_MS);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    return { secret, url: appUrl(secret, user.email) };
  }

  /** The first code from the app proves that it was added. Backup codes are shown once. */
  async confirmApp(auth: AuthContext, code: string): Promise<{ backupCodes: string[] | null }> {
    this.limit(auth);
    const kept = await this.prisma.panelChallenge.findUnique({
      where: { sessionId_purpose: { sessionId: auth.sessionId, purpose: 'app_setup' } },
    });
    if (!kept || kept.expiresAt <= new Date()) throw again();
    const secret = this.sealer.open(kept.value);
    const step = secret && stepOfCode(secret, code, Date.now());
    if (!step) throw wrong();
    return this.add(auth, 'app', async (tx) => {
      // The same code sent twice at once: only one of them finds the waiting secret.
      const { count } = await tx.panelChallenge.deleteMany({
        where: { sessionId: auth.sessionId, purpose: 'app_setup', value: kept.value },
      });
      if (count === 0) throw again();
      await tx.panelAccess.update({
        where: { userId: auth.userId },
        data: { appSecret: kept.value, appLastStep: step },
      });
    });
  }

  async startPasskey(auth: AuthContext): Promise<PublicKeyCredentialCreationOptionsJSON> {
    await this.maySetUp(auth);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      include: { panelAccess: { include: { passkeys: true } } },
    });
    const known = user.panelAccess?.passkeys ?? [];
    if (known.length >= MAX_PASSKEYS) {
      throw new AppException(HttpStatus.CONFLICT, 'PANEL_TOO_MANY', 'Remove a passkey first');
    }
    const options = await generateRegistrationOptions({
      rpName: 'VIBNI',
      rpID: this.rpID,
      userName: user.email,
      userDisplayName: user.name,
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      excludeCredentials: known.map((key) => ({
        id: key.credentialId,
        transports: key.transports as AuthenticatorTransportFuture[],
      })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    });
    await this.remember(auth, 'passkey_setup', options.challenge, CHALLENGE_MS);
    return options;
  }

  async addPasskey(
    auth: AuthContext,
    name: string,
    response: RegistrationResponseJSON,
  ): Promise<{ backupCodes: string[] | null }> {
    this.limit(auth);
    const expectedChallenge = await this.take(auth, 'passkey_setup');
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: this.origin,
      expectedRPID: this.rpID,
      requireUserVerification: true,
    }).catch(() => null);
    if (!result?.verified) throw wrong();
    const { credential } = result.registrationInfo;
    return this.add(auth, 'passkey', async (tx) => {
      const { count } = await tx.panelPasskey.createMany({
        data: {
          userId: auth.userId,
          credentialId: credential.id,
          publicKey: credential.publicKey,
          counter: credential.counter,
          transports: credential.transports ?? [],
          name,
        },
        skipDuplicates: true,
      });
      if (count === 0) throw again();
    });
  }

  /** New backup codes; the old ones stop working. */
  async newBackupCodes(auth: AuthContext): Promise<{ backupCodes: string[] }> {
    await this.fresh(this.prisma, auth);
    return this.prisma.$transaction(async (tx) => {
      const backupCodes = await this.writeBackupCodes(tx, auth.userId);
      await this.note(auth, 'panel.backup_codes_renewed', {}, tx);
      return { backupCodes };
    });
  }

  async removePasskey(auth: AuthContext, id: string): Promise<void> {
    await this.remove(auth, 'passkey', (tx) =>
      tx.panelPasskey.deleteMany({ where: { id, userId: auth.userId } }),
    );
  }

  async removeApp(auth: AuthContext): Promise<void> {
    await this.remove(auth, 'app', (tx) =>
      tx.panelAccess.updateMany({
        where: { userId: auth.userId, appSecret: { not: null } },
        data: { appSecret: null },
      }),
    );
  }

  // ── The second step itself ────────────────────────────

  async startCheck(auth: AuthContext): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const keys = await this.prisma.panelPasskey.findMany({ where: { userId: auth.userId } });
    if (keys.length === 0) throw notFound('Passkey');
    const options = await generateAuthenticationOptions({
      rpID: this.rpID,
      userVerification: 'required',
      allowCredentials: keys.map((key) => ({
        id: key.credentialId,
        transports: key.transports as AuthenticatorTransportFuture[],
      })),
    });
    await this.remember(auth, 'passkey_check', options.challenge, CHALLENGE_MS);
    return options;
  }

  /** Opens the panel for 12 hours, or confirms it again before a dangerous action. */
  async check(auth: AuthContext, proof: Proof): Promise<PanelState> {
    this.limit(auth);
    const { userId, sessionId } = auth;
    await this.attempt(auth);
    const right =
      'code' in proof
        ? await this.rightCode(userId, proof.code)
        : 'backupCode' in proof
          ? await this.rightBackupCode(userId, proof.backupCode)
          : await this.rightPasskey(auth, proof.passkey);
    if (!right) throw wrong();
    await this.prisma.$transaction(async (tx) => {
      await tx.panelAccess.update({
        where: { userId },
        data: { failedAttempts: 0, lockedUntil: null },
      });
      const open = await tx.panelSession.findFirst({
        where: { sessionId, expiresAt: { gt: new Date() } },
      });
      await this.open(tx, sessionId, open?.expiresAt);
      if ('backupCode' in proof) await this.note(auth, 'panel.backup_code_used', {}, tx);
      if (!open) await this.note(auth, 'panel.opened', {}, tx);
    });
    return this.state(auth);
  }

  async close({ sessionId }: AuthContext): Promise<void> {
    await this.prisma.panelSession.deleteMany({ where: { sessionId } });
  }

  // ── Inside ────────────────────────────────────────────

  private limit({ userId }: AuthContext): void {
    this.limiter.hit(`panel:user:${userId}`, 20, 15 * MINUTE);
  }

  /**
   * Counts the attempt before it is checked, so that many at once cannot get more tries. Kept in
   * the database: a restart or another server does not give new ones.
   */
  private async attempt(auth: AuthContext): Promise<void> {
    const { userId } = auth;
    const now = new Date();
    const until = new Date(now.getTime() + LOCKED_MS);
    const [row] = await this.prisma.$queryRaw<{ locked: boolean }[]>`
      UPDATE panel_access SET
        failed_attempts = CASE WHEN locked_until IS NULL THEN failed_attempts + 1 ELSE 1 END,
        locked_until = CASE WHEN locked_until IS NULL AND failed_attempts + 1 >= ${MAX_FAILED}::int
          THEN ${until}::timestamptz ELSE NULL END
      WHERE user_id = ${userId}::uuid AND (locked_until IS NULL OR locked_until <= ${now})
      RETURNING locked_until IS NOT NULL AS locked`;
    if (row) {
      if (row.locked) await this.note(auth, 'panel.last_attempt', {});
      return;
    }
    const access = await this.prisma.panelAccess.findUnique({ where: { userId } });
    if (!access) throw again();
    throw new AppException(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', 'Too many attempts');
  }

  private async rightCode(userId: string, code: string): Promise<boolean> {
    const access = await this.prisma.panelAccess.findUnique({ where: { userId } });
    const secret = access?.appSecret && this.sealer.open(access.appSecret);
    const step = secret && stepOfCode(secret, code, Date.now());
    if (!step) return false;
    // Each code once: a later step than the last one used.
    const { count } = await this.prisma.panelAccess.updateMany({
      where: { userId, appSecret: access.appSecret, appLastStep: { lt: step } },
      data: { appLastStep: step },
    });
    return count === 1;
  }

  private async rightBackupCode(userId: string, code: string): Promise<boolean> {
    const { count } = await this.prisma.panelBackupCode.deleteMany({
      where: { userId, codeHash: hashToken(code.toUpperCase().replace(/[^A-Z2-7]/g, '')) },
    });
    return count === 1;
  }

  private async rightPasskey(
    auth: AuthContext,
    response: AuthenticationResponseJSON,
  ): Promise<boolean> {
    const expectedChallenge = await this.take(auth, 'passkey_check');
    const key = await this.prisma.panelPasskey.findFirst({
      where: { userId: auth.userId, credentialId: response.id },
    });
    if (!key) return false;
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: this.origin,
      expectedRPID: this.rpID,
      requireUserVerification: true,
      credential: {
        id: key.credentialId,
        publicKey: new Uint8Array(key.publicKey),
        counter: Number(key.counter),
      },
    }).catch(() => null);
    if (!result?.verified) return false;
    const { count } = await this.prisma.panelPasskey.updateMany({
      where: { id: key.id, counter: key.counter },
      data: { counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() },
    });
    return count === 1;
  }

  private async open(tx: Tx, sessionId: string, until?: Date): Promise<void> {
    const confirmedAt = new Date();
    const expiresAt = until ?? new Date(confirmedAt.getTime() + PANEL_SESSION_MS);
    await tx.panelSession.upsert({
      where: { sessionId },
      create: { sessionId, confirmedAt, expiresAt },
      update: { confirmedAt, expiresAt },
    });
  }

  private async hasMethod(db: Tx, userId: string): Promise<boolean> {
    const found = await db.panelAccess.findFirst({
      where: { userId, OR: [{ appSecret: { not: null } }, { passkeys: { some: {} } }] },
    });
    return found !== null;
  }

  /** The very first method needs only the sign-in; each next one a fresh second step. */
  private async maySetUp(auth: AuthContext, db: Tx = this.prisma): Promise<boolean> {
    if (!(await this.hasMethod(db, auth.userId))) return true;
    await this.fresh(db, auth);
    return false;
  }

  private async fresh(db: Tx, { sessionId }: AuthContext): Promise<void> {
    const open = await db.panelSession.findFirst({
      where: { sessionId, expiresAt: { gt: new Date() } },
    });
    if (!open)
      throw new AppException(HttpStatus.FORBIDDEN, 'PANEL_LOCKED', 'The second step is needed');
    if (open.confirmedAt.getTime() <= Date.now() - CONFIRMED_FOR_MS)
      throw new AppException(HttpStatus.FORBIDDEN, 'PANEL_CONFIRM', 'Make the second step again');
  }

  /** One change of the methods at a time: two first ones at once cannot both be "the first". */
  private async lock(tx: Tx, userId: string): Promise<void> {
    await tx.panelAccess.createMany({ data: { userId }, skipDuplicates: true });
    await tx.$queryRaw`SELECT 1 FROM panel_access WHERE user_id = ${userId}::uuid FOR UPDATE`;
  }

  private async add(
    auth: AuthContext,
    method: 'app' | 'passkey',
    write: (tx: Tx) => Promise<void>,
  ): Promise<{ backupCodes: string[] | null }> {
    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, auth.userId);
      const first = await this.maySetUp(auth, tx);
      await write(tx);
      await this.note(auth, 'panel.method_added', { method }, tx);
      if (!first) return { backupCodes: null };
      await this.open(tx, auth.sessionId);
      return { backupCodes: await this.writeBackupCodes(tx, auth.userId) };
    });
  }

  private async remove(
    auth: AuthContext,
    method: 'app' | 'passkey',
    write: (tx: Tx) => Promise<{ count: number }>,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, auth.userId);
      await this.fresh(tx, auth);
      if ((await write(tx)).count === 0) throw notFound('Method');
      if (!(await this.hasMethod(tx, auth.userId))) {
        throw new AppException(HttpStatus.CONFLICT, 'PANEL_LAST_METHOD', 'Add another one first');
      }
      await this.note(auth, 'panel.method_removed', { method }, tx);
    });
  }

  private async writeBackupCodes(tx: Tx, userId: string): Promise<string[]> {
    const codes = Array.from({ length: BACKUP_CODES }, () => base32(randomBytes(10)));
    await tx.panelBackupCode.deleteMany({ where: { userId } });
    await tx.panelBackupCode.createMany({
      data: codes.map((code) => ({ userId, codeHash: hashToken(code) })),
    });
    return codes.map((code) => code.match(/.{4}/g)!.join('-'));
  }

  private async remember(
    { sessionId }: AuthContext,
    purpose: Purpose,
    value: string,
    ms: number,
  ): Promise<void> {
    const data = { value, expiresAt: new Date(Date.now() + ms) };
    await this.prisma.panelChallenge.upsert({
      where: { sessionId_purpose: { sessionId, purpose } },
      create: { sessionId, purpose, ...data },
      update: data,
    });
  }

  /** What the device had to sign; gone after the first try, right or wrong. */
  private async take({ sessionId }: AuthContext, purpose: Purpose): Promise<string> {
    const [row] = await this.prisma.$queryRaw<{ value: string }[]>`
      DELETE FROM panel_challenge
      WHERE session_id = ${sessionId}::uuid AND purpose = ${purpose} AND expires_at > ${new Date()}
      RETURNING value`;
    if (!row) throw again();
    return row.value;
  }

  private note(
    { userId }: AuthContext,
    action: string,
    metadata: Prisma.InputJsonObject,
    tx?: Tx,
  ): Promise<void> {
    return this.audit.record(
      { actorUserId: userId, action, entityType: 'panel', entityId: userId, metadata },
      tx,
    );
  }
}
