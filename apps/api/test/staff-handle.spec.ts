import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createOrgWithLocation,
  createTestApp,
  expectError,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

/** Owner 02.01.2027: a short address of each specialist that stays when the name is changed. */
let ctx: TestContext;
let owner: SignedInUser;
let base: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  base = await salonOf(owner);
});

const salonOf = async (user: SignedInUser) => {
  const { orgId, locationId } = await createOrgWithLocation(ctx, user, 'Handles');
  return `/v1/organizations/${orgId}/locations/${locationId}`;
};
const add = (displayName: string, at = base) =>
  ctx.http().post(`${at}/staff`).set(owner.auth).send({ displayName });
const change = (staff: { id: string; version: number }, body: object, user = owner) =>
  ctx
    .http()
    .patch(`${base}/staff/${staff.id}`)
    .set(user.auth)
    .send({ version: staff.version, ...body });

describe('the handle of a specialist', () => {
  it('is made from the name in any alphabet, numbered when taken, and never a page of the salon', async () => {
    const handles = [];
    for (const name of [
      'Łukasz Żółć',
      'Назар',
      'Nazar',
      'NAZAR!',
      'Γιώργος',
      '李',
      'privacy',
      'X'.repeat(80),
    ])
      handles.push((await add(name).expect(201)).body.handle);
    expect(handles.slice(0, 7)).toEqual([
      'lukasz-zolc',
      'nazar',
      'nazar-2',
      'nazar-3',
      'giorgos',
      'specialist',
      'privacy-2',
    ]);
    expect(handles[7].length).toBeLessThanOrEqual(40);
    // Another salon counts for itself.
    expect((await add('Nazar', await salonOf(owner)).expect(201)).body.handle).toBe('nazar');
  });

  it('several added at once get different ones', async () => {
    const added = await Promise.all(Array.from({ length: 6 }, () => add('Nazar')));
    expect(added.map((r) => r.status)).toEqual(Array(6).fill(201));
    expect(added.map((r) => r.body.handle).sort()).toEqual([
      'nazar',
      'nazar-2',
      'nazar-3',
      'nazar-4',
      'nazar-5',
      'nazar-6',
    ]);
  });

  it('stays with a new name; changes only on request; earlier ones stay theirs', async () => {
    const nazar = (await add('Nazar').expect(201)).body;
    const renamed = (await change(nazar, { displayName: 'Nazar Bondar' }).expect(200)).body;
    expect(renamed.handle).toBe('nazar');
    const moved = (await change(renamed, { handle: 'nazar-bondar' }).expect(200)).body;
    expect(moved.handle).toBe('nazar-bondar');
    expect(moved.oldHandles).toBeUndefined();
    // A newcomer never takes over the printed link of another person.
    const other = (await add('Nazar').expect(201)).body;
    expect(other.handle).toBe('nazar-2');
    for (const handle of ['nazar', 'nazar-bondar', 'regulamin'])
      expectError((await change(other, { handle }).expect(409)).body, 'HANDLE_TAKEN');
    // Their own earlier one can be taken back.
    const back = (await change(moved, { handle: 'nazar' }).expect(200)).body;
    expect(back.handle).toBe('nazar');
    const row = await ctx.prisma.staffMember.findUniqueOrThrow({ where: { id: nazar.id } });
    expect(row.oldHandles).toEqual(['nazar-bondar']);
  });

  it('two who want the same: one gets it', async () => {
    const [a, b] = [(await add('Anna')).body, (await add('Iga')).body];
    const answers = await Promise.all([change(a, { handle: 'top' }), change(b, { handle: 'top' })]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('only letters, digits and "-", no ids; a stranger cannot change it', async () => {
    const nazar = (await add('Nazar')).body;
    for (const handle of ['a', 'na zar', '-nazar', 'nazar/', 'ż-ó', 'x'.repeat(41), nazar.id])
      await change(nazar, { handle }).expect(400);
    const stranger = await signUp(ctx, 'stranger@example.com');
    expect((await change(nazar, { handle: 'mine' }, stranger)).status).toBeGreaterThanOrEqual(403);
  });
});
