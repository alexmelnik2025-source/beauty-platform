import 'reflect-metadata';
import { DiscoveryModule } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { expect } from 'vitest';
import { AppModule } from '../src/app.module';
import { CustomerViewsService } from '../src/audit-log/customer-views.service';
import { configureApp } from '../src/app.setup';
import { RateLimiterService } from '../src/common/rate-limiter.service';
import type { RequestTiming } from '../src/common/request-timing';
import { APP_CONFIG, type AppConfig } from '../src/config/config';
import { MailService, MemoryMailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { MemorySmsService, SmsService } from '../src/sms/sms.service';
import { MemoryPushSender, PushSender } from '../src/push/push.sender';
import { ClientPushSender, MemoryClientPushSender } from '../src/client-push/client-push.sender';
import { requireTestDatabaseUrl } from './global-setup';

export const PASSWORD = 'correct-horse-battery';

export interface TestContext {
  app: NestExpressApplication;
  prisma: PrismaService;
  mail: MemoryMailService;
  push: MemoryPushSender;
  /** Push to the client app (Expo), kept in memory. */
  clientPush: MemoryClientPushSender;
  sms: MemorySmsService;
  http: () => ReturnType<typeof request>;
}

export async function createTestApp(
  options: { timing?: (timing: RequestTiming) => void; cors?: 'any' | string[] } = {},
): Promise<TestContext> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule, DiscoveryModule],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app, { docs: true, timing: options.timing, cors: options.cors });
  await app.init();
  const mail = app.get(MailService);
  if (!(mail instanceof MemoryMailService)) {
    throw new Error('Tests must run with MAIL_TRANSPORT=memory');
  }
  const push = app.get(PushSender);
  if (!(push instanceof MemoryPushSender)) {
    throw new Error('Tests must run with PUSH_TRANSPORT=memory');
  }
  const clientPush = app.get(ClientPushSender);
  if (!(clientPush instanceof MemoryClientPushSender)) {
    throw new Error('Tests must run with CLIENT_PUSH_TRANSPORT=memory');
  }
  const sms = app.get(SmsService);
  if (!(sms instanceof MemorySmsService)) {
    throw new Error('Tests must run with SMS_TRANSPORT=memory');
  }
  return {
    app,
    prisma: app.get(PrismaService),
    mail,
    push,
    clientPush,
    sms,
    http: () => request(app.getHttpServer()),
  };
}

/** Empties every table (fast, keeps migrations) and resets in-memory state. */
export async function resetState(ctx: TestContext): Promise<void> {
  const databaseUrl = requireTestDatabaseUrl();
  if (ctx.app.get<AppConfig>(APP_CONFIG).DATABASE_URL !== databaseUrl) {
    throw new Error('Refusing to reset a database that does not match TEST_DATABASE_URL');
  }
  await ctx.app.get(CustomerViewsService).flush();
  await ctx.prisma.$executeRawUnsafe(
    'TRUNCATE TABLE app_user, organization, audit_log, notification_outbox, idempotency_key, person, client_login_code, staff_login_code RESTART IDENTITY CASCADE',
  );
  ctx.mail.clear();
  ctx.push.clear();
  ctx.clientPush.clear();
  ctx.sms.clear();
  ctx.app.get(RateLimiterService).reset();
}

/** The one-time code from the last email sent to `email`. */
export function codeFromEmail(ctx: TestContext, email: string): string {
  const message = ctx.mail.lastTo(email);
  const match = message?.text.match(/(?:Kod|Код|Code): (\S+)/);
  if (!match?.[1]) {
    throw new Error(`No code in the last email to ${email}`);
  }
  return match[1];
}

export interface SignedInUser {
  userId: string;
  email: string;
  accessToken: string;
  auth: { Authorization: string };
}

/** Registers, confirms the email and signs in (web client). */
export async function signUp(
  ctx: TestContext,
  email: string,
  name = 'Test Owner',
): Promise<SignedInUser> {
  await ctx.http().post('/v1/auth/register').send({ email, password: PASSWORD, name }).expect(202);
  await ctx
    .http()
    .post('/v1/auth/verify-email')
    .send({ token: codeFromEmail(ctx, email) })
    .expect(200);
  const res = await ctx
    .http()
    .post('/v1/auth/login')
    .send({ email, password: PASSWORD })
    .expect(200);
  return {
    userId: res.body.user.id,
    email,
    accessToken: res.body.accessToken,
    auth: { Authorization: `Bearer ${res.body.accessToken}` },
  };
}

/** N94: the second step of a platform administrator, already made on this signed-in device. */
export async function openPanel(ctx: TestContext, user: SignedInUser): Promise<void> {
  const claims = JSON.parse(
    Buffer.from(user.accessToken.split('.')[1]!, 'base64url').toString('utf8'),
  ) as { sid: string };
  await ctx.prisma.panelSession.create({
    data: {
      sessionId: claims.sid,
      confirmedAt: new Date(),
      expiresAt: new Date(Date.now() + 12 * 3_600_000),
    },
  });
}

export const LOCATION = {
  name: 'Barber Mokotów',
  addressLine: 'ul. Puławska 1',
  city: 'Warszawa',
  postalCode: '02-515',
};

/** Online booking can be switched on only with the salon's booking terms and privacy policy. */
export const LEGAL_TEXTS = {
  bookingTerms: '# Regulamin rezerwacji\n\nRezerwacja jest bezpłatna.',
  privacyPolicy: '# Polityka prywatności\n\nAdministratorem danych jest Salon.',
};

export async function createOrgWithLocation(
  ctx: TestContext,
  user: SignedInUser,
  orgName: string,
): Promise<{ orgId: string; locationId: string; slug: string }> {
  const org = await ctx
    .http()
    .post('/v1/organizations')
    .set(user.auth)
    .send({ name: orgName })
    .expect(201);
  const location = await ctx
    .http()
    .post(`/v1/organizations/${org.body.id}/locations`)
    .set(user.auth)
    .send({ ...LOCATION, name: `${orgName} Centrum` })
    .expect(201);
  return { orgId: org.body.id, locationId: location.body.id, slug: location.body.slug };
}

export function expectError(body: { error?: { code?: string } }, code: string): void {
  expect(body.error?.code).toBe(code);
}
