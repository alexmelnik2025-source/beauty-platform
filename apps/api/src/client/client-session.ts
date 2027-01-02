import { HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import { AppException } from '../common/app-exception';
import { generateToken, hashToken } from '../common/crypto';
import type { ClientType, Locale, Person, Prisma } from '../generated/prisma/client';
import type { PersonResponse } from './person.responses';

const DAY_MS = 86_400_000;
export const CLIENT_SESSION_DAYS = 90;

export const CLIENT_COOKIE = 'bp_client';
/** The cookie is only sent to the client app endpoints, never to the salon API. */
const COOKIE_PATH = '/v1/client';

export interface NewClientSession {
  person: Person;
  token: string;
  expiresAt: Date;
  /** The email had no account yet: it was made with this sign-in ("Masz teraz konto"). */
  created: boolean;
}

/**
 * Signs a client in to "My visits" for an email that was just confirmed with a
 * one-time code (the sign-in code, or the code of an online booking).
 * Only the hash of the token is stored.
 */
export async function createClientSession(
  tx: Prisma.TransactionClient,
  input: {
    email: string;
    locale?: Locale;
    clientType: ClientType;
    userAgent: string | null;
  },
): Promise<NewClientSession> {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + CLIENT_SESSION_DAYS * DAY_MS);
  const known = await tx.person.findUnique({ where: { email: input.email }, select: { id: true } });
  const person = await tx.person.upsert({
    where: { email: input.email },
    create: { email: input.email, locale: input.locale ?? 'pl' },
    update: { lastSeenAt: new Date(), ...(input.locale ? { locale: input.locale } : {}) },
  });
  await tx.clientSession.create({
    data: {
      personId: person.id,
      clientType: input.clientType,
      tokenHash: hashToken(token),
      userAgent: input.userAgent?.slice(0, 300) ?? null,
      expiresAt,
    },
  });
  return { person, token, expiresAt, created: known === null };
}

export function toPerson(person: Person): PersonResponse {
  return {
    id: person.id,
    email: person.email,
    locale: person.locale,
    receiveVisitSummary: person.receiveVisitSummary,
    birthday: person.birthday,
  };
}

export const notSignedIn = () =>
  new AppException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', 'Sign in with an email code');

/**
 * A signed-in client is about to write something that is found by e-mail only. The account may be
 * being deleted right now: that waits for this transaction, or this one is refused after it.
 * Otherwise a visit or a place on a waiting list would outlive the account.
 */
export async function keepAccount(tx: Prisma.TransactionClient, email: string): Promise<void> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT id FROM person WHERE email = ${email} FOR KEY SHARE`;
  if (!rows.length) throw notSignedIn();
}

export function setClientCookie(res: Response, token: string, expiresAt: Date, secure: boolean) {
  res.cookie(CLIENT_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: COOKIE_PATH,
    expires: expiresAt,
  });
}

export function clearClientCookie(res: Response, secure: boolean): void {
  res.clearCookie(CLIENT_COOKIE, { httpOnly: true, secure, sameSite: 'strict', path: COOKIE_PATH });
}
