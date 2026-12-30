import { afterAll, beforeAll, expect, it } from 'vitest';
import { grayscalePhoto } from './f010-photo-fixture';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import { sampleImage } from './profile-image';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
  await resetState(ctx);
});

afterAll(async () => {
  await ctx.app.close();
});

it('keeps the original portrait after invalid, oversized and cross-salon replacements', async () => {
  const owner = await signUp(ctx, 'owner@example.com');
  const salon = await createOrgWithLocation(ctx, owner, 'Barber');
  const other = await signUp(ctx, 'other@example.com');
  const second = await createOrgWithLocation(ctx, other, 'Other');
  const base = `/v1/organizations/${salon.orgId}/locations/${salon.locationId}`;
  const otherBase = `/v1/organizations/${second.orgId}/locations/${second.locationId}`;
  const staff = await ctx
    .http()
    .post(`${base}/staff`)
    .set(owner.auth)
    .send({ displayName: 'Kasia' })
    .expect(201);
  const path = `/staff/${staff.body.id}/photo`;
  const upload = (bytes: Buffer, url = base, user = owner) =>
    ctx
      .http()
      .put(url + path)
      .set(user.auth)
      .set('Content-Type', 'image/png')
      .send(bytes);

  const original = await sampleImage('png');
  const first = await upload(original).expect(200);
  expectError((await upload(original.subarray(0, 40)).expect(415)).body, 'UNSUPPORTED_PHOTO');
  expectError((await upload(await grayscalePhoto()).expect(413)).body, 'PHOTO_TOO_LARGE');
  await upload(await sampleImage('png', 16), otherBase, other).expect(404);
  await ctx
    .http()
    .delete(otherBase + path)
    .set(other.auth)
    .expect(404);

  const file = await ctx.http().get(first.body.url).buffer(true).expect(200);
  expect(file.body).toEqual(original);
  expect(
    await ctx.prisma.photo.findMany({ select: { id: true, locationId: true, staffId: true } }),
  ).toEqual([{ id: first.body.id, locationId: salon.locationId, staffId: staff.body.id }]);
});
