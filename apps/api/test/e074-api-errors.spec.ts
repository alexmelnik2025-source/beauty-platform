import { gzipSync } from 'node:zlib';
import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { formatTiming, type RequestTiming } from '../src/common/request-timing';
import { InvitationsService } from '../src/organizations/invitations.service';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type TestContext,
} from './helpers';

let ctx: TestContext;
const timings: RequestTiming[] = [];

beforeAll(async () => {
  ctx = await createTestApp({ timing: (t) => timings.push(t) });
  await resetState(ctx);
  // Streaming the gzip body needs a listening port before SuperTest writes the first byte.
  await ctx.app.listen(0, '127.0.0.1');
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await ctx.app.close();
});

const link = '/v1/invitations/private-invite';
const internalError = {
  error: {
    code: 'INTERNAL_ERROR',
    message: 'Internal server error',
    requestId: expect.any(String),
  },
};

it('keeps database errors private, including the link in the error log', async () => {
  const logged = vi.spyOn(Logger.prototype, 'error');
  vi.spyOn(ctx.app.get(InvitationsService), 'preview').mockImplementationOnce(async () => {
    return ctx.prisma.$queryRaw<never>`SELECT 1 / 0`;
  });
  const res = await ctx.http().get(link).expect(500);
  expect(res.body).toEqual(internalError);
  expect(logged).toHaveBeenCalled();
  expect(JSON.stringify(logged.mock.calls)).not.toContain('private-invite');
});

it('does not disclose mail or unexpected exception details', async () => {
  const failure = new Error('other@example.test +48500600700 /app/src/file.ts');
  vi.spyOn(ctx.mail, 'send').mockRejectedValueOnce(failure);
  const mail = await ctx
    .http()
    .post('/v1/auth/register')
    .send({ name: 'Jan', email: 'jan@example.test', password: 'valid-length' })
    .expect(500);
  expect(mail.body).toEqual(internalError);
  vi.spyOn(ctx.app.get(InvitationsService), 'preview').mockRejectedValueOnce(failure);
  const unexpected = await ctx.http().get(link).expect(500);
  expect(unexpected.body).toEqual(internalError);
});

it.each([
  [link, '/v1/invitations/:token'],
  [
    '/v1/public/appointments/private-invite/calendar.ics',
    '/v1/public/appointments/:token/calendar.ics',
  ],
  [
    '/v1/public/locations/salon/gift-vouchers/private-invite',
    '/v1/public/locations/:slug/gift-vouchers/:code',
  ],
])('times %s without recording the personal link', async (url, route) => {
  await ctx.http().get(url).query({ code: 'private-query' }).expect(404);
  const timing = timings.at(-1)!;
  expect(timing.path).toBe(route);
  expect(formatTiming(timing)).not.toContain('private-');
});

it('keeps a mistyped link out of both the timing and the 404 response', async () => {
  const res = await ctx
    .http()
    .get(link + '/typo?code=private-query')
    .expect(404);
  expect.soft(res.text).not.toContain('private-');
  expect(formatTiming(timings.at(-1)!)).not.toContain('private-');
});

it('does not echo a password from malformed JSON or log the link before routing', async () => {
  const res = await ctx
    .http()
    .post(link + '/accept')
    .type('json')
    .send('{"password":test-X1}')
    .expect(400);
  expect.soft(res.text).not.toContain('test-X1');
  expect(formatTiming(timings.at(-1)!)).not.toContain('private-invite');
});

it.each([
  ['/v1/auth/register', 'password', 'short-x'],
  ['/v1/auth/code/verify', 'code', 'bad-code'],
  ['/v1/auth/login', 'password', 'nul\0password'],
])('identifies the invalid field on %s without echoing the value', async (url, field, value) => {
  const res = await ctx
    .http()
    .post(url)
    .set('x-request-id', 'a'.repeat(10_000))
    .send({ email: 'jan@example.test', name: 'Jan', [field]: value })
    .expect(400);
  expect(res.headers['x-request-id']).toMatch(/^[a-z0-9-]{8,64}$/i);
  expect(res.body.error).toMatchObject({
    code: 'VALIDATION_ERROR',
    requestId: res.headers['x-request-id'],
    details: [{ path: field, message: expect.any(String) }],
  });
  expect(res.text).not.toContain(JSON.stringify(value).slice(1, -1));
});

it('does not repeat an unsupported encoding from a request header', async () => {
  const res = await ctx
    .http()
    .post('/v1/auth/login')
    .type('json')
    .set('Content-Encoding', 'private-value')
    .send('{}')
    .expect(415);
  expect(res.text).not.toContain('private-value');
});

it('rejects large, compressed and unsupported bodies and stays healthy', async () => {
  const body = JSON.stringify({ name: 'x'.repeat(5 * 1024 * 1024) });
  const post = () => ctx.http().post('/v1/auth/login').type('json');
  await post().send(body).expect(413);
  const compressed = post().set('Content-Encoding', 'gzip');
  compressed.write(gzipSync(body));
  await compressed.expect(413);
  await post().set('Content-Type', 'application/json; charset=x-unknown').send('{}').expect(415);
  await ctx.http().get('/v1/health').expect(200);
});

it('preserves multilingual notes and refuses edits from another salon', async () => {
  const owner = await signUp(ctx, 'owner@example.test');
  const other = await signUp(ctx, 'other@example.test');
  const salon = await createOrgWithLocation(ctx, owner, 'Salon A');
  const foreign = await createOrgWithLocation(ctx, other, 'Salon B');
  const customers = (org: string) => `/v1/organizations/${org}/customers`;
  const note = 'Łódź\nПривіт 👩‍💻\u200b!';
  const { body } = await ctx
    .http()
    .post(customers(salon.orgId))
    .set(owner.auth)
    .send({ name: ' Ola ', phone: '+48500600700', note: `  ${note}\ud800  ` })
    .expect(201);
  expect(body).toMatchObject({ name: 'Ola', note });
  for (const org of [salon.orgId, foreign.orgId]) {
    const res = await ctx
      .http()
      .patch(`${customers(org)}/${body.id}`)
      .set(other.auth)
      .send({ version: body.version, note: 'changed' })
      .expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.text).not.toContain('Łódź');
  }
  expect(await ctx.prisma.customer.findUniqueOrThrow({ where: { id: body.id } })).toMatchObject({
    note,
    version: body.version,
  });
});
