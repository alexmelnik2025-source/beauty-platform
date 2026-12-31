import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { z } from 'zod';
import { registeredResponseSchema } from '../src/common/openapi';
import { addDays, isoWeekday, localToday } from '../src/scheduling/time';
import {
  createOrgWithLocation,
  createTestApp,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const api = JSON.parse(
  readFileSync(join(__dirname, '../../../packages/api-client/openapi.json'), 'utf8'),
);
const root = '/v1/organizations/{orgId}/locations/{locationId}';
const service = '/services/{serviceId}';
const staff = '/staff/{staffId}';
const haircut = { name: 'Cut', durationMinutes: 30, priceGrosze: 0 };
let ctx: TestContext;
let owner: SignedInUser;
let other: SignedInUser;
let ids: Record<string, string>;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  owner = await signUp(ctx, 'owner@example.com');
  other = await signUp(ctx, 'other@example.com');
  await createOrgWithLocation(ctx, other, 'Other');
  ids = await createOrgWithLocation(ctx, owner, 'Salon');
});

// Use the published operation's response, including its status and nested strict objects.
async function check(
  method: 'get' | 'post' | 'put' | 'patch' | 'delete',
  path: string,
  data?: object,
) {
  const template = root + path;
  const url = template.replace(/\{(\w+)\}/g, (_, key: string) => ids[key]!);
  const request = (user: SignedInUser) => {
    const req = ctx.http()[method](url).set(user.auth);
    return method === 'get' ? req.query(data ?? {}) : req.send(data);
  };
  const denied = await request(other).expect(404);
  expect(denied.body).toEqual({
    error: { code: 'NOT_FOUND', message: 'Organization not found', requestId: expect.any(String) },
  });
  const status = method === 'delete' ? 204 : method === 'post' ? 201 : 200;
  const response = await request(owner).expect(status);
  const documented = api.paths[template][method].responses[status];
  if (status === 204) {
    expect(documented.content).toBeUndefined();
    expect(response.text).toBe('');
  } else {
    const ref = documented.content['application/json'].schema.$ref;
    const name = ref.split('/').pop();
    const schema = registeredResponseSchema(name);
    const { $schema: _meta, ...published } = z.toJSONSchema(schema, {
      target: 'openapi-3.0',
      io: 'output',
    });
    expect(api.components.schemas[name]).toEqual(published);
    schema.parse(response.body);
  }
  return response.body;
}

async function createPair() {
  ids.serviceId = (await check('post', '/services', { ...haircut, priceGrosze: 8500 })).id;
  ids.staffId = (
    await check('post', '/staff', { displayName: 'Ada', serviceIds: [ids.serviceId] })
  ).id;
}

it('keeps uncategorized and categorized services readable through edits and deletion', async () => {
  const categories = '/service-categories';
  const category = categories + '/{serviceCategoryId}';
  expect(await check('get', categories)).toEqual([]);
  expect(await check('get', '/services')).toEqual([]);
  expect(await check('put', categories + '/order', { categoryIds: [] })).toEqual([]);
  expect(await check('put', '/services/order', { serviceIds: [] })).toEqual([]);
  const created = await check('post', categories, { name: 'Hair' });
  ids.serviceCategoryId = created.id;
  const renamed = await check('patch', category, { version: created.version, name: 'Cuts' });
  expect(renamed.name).toBe('Cuts');
  expect(await check('put', categories + '/order', { categoryIds: [created.id] })).toMatchObject([
    { name: renamed.name },
  ]);
  expect(await check('get', categories)).toHaveLength(1);
  const basic = await check('post', '/services', haircut);
  ids.serviceId = basic.id;
  expect(basic).toMatchObject({
    description: null,
    categoryId: null,
    color: null,
    staffIds: [],
    priceGrosze: 0,
  });
  expect(await check('get', service)).toEqual(basic);
  const details = {
    description: 'Short cut',
    categoryId: created.id,
    color: '#123456',
    priceGrosze: 8500,
  };
  expect(await check('patch', service, { version: basic.version, ...details })).toMatchObject(
    details,
  );
  expect(await check('put', '/services/order', { serviceIds: [basic.id] })).toMatchObject([
    details,
  ]);
  expect(await check('get', '/services')).toMatchObject([details]);
  await check('delete', category);
  const current = await check('get', service);
  expect(current.categoryId).toBeNull();
  const cleared = { description: null, color: null };
  expect(await check('patch', service, { version: current.version, ...cleared })).toMatchObject(
    cleared,
  );
  await check('delete', service);
  expect(await check('get', '/services')).toEqual([]);
});

it('returns only staff profile fields and reflects assignments from both sides', async () => {
  expect(await check('get', '/staff')).toEqual([]);
  expect(await check('put', '/staff/order', { staffIds: [] })).toEqual([]);
  const profile = await check('post', '/staff', { displayName: 'Ada', languages: [] });
  ids.staffId = profile.id;
  expect(profile).toMatchObject({
    userId: null,
    bio: null,
    photoUrl: null,
    serviceIds: [],
    languages: [],
  });
  expect(await check('get', staff)).toEqual(profile);
  expect(await check('patch', staff, { version: profile.version, bio: 'Barber' })).toMatchObject({
    bio: 'Barber',
  });
  expect(await check('put', staff + '/languages', { languages: ['pl', 'uk'] })).toMatchObject({
    languages: ['pl', 'uk'],
  });
  expect(await check('put', '/staff/order', { staffIds: [profile.id] })).toMatchObject([
    { id: profile.id },
  ]);
  ids.serviceId = (await check('post', '/services', haircut)).id;
  const current = await check('get', staff);
  expect(await check('patch', staff, { version: current.version, bio: null })).toMatchObject({
    bio: null,
  });
  const serviceIds = [ids.serviceId];
  expect(await check('put', staff + '/services', { serviceIds })).toMatchObject({ serviceIds });
  expect(await check('get', '/staff')).toMatchObject([{ serviceIds }]);
  for (const staffIds of [[], [profile.id]]) {
    expect(await check('put', service + '/staff', { staffIds })).toMatchObject({ staffIds });
  }
  expect(await check('put', staff + '/services', { serviceIds: [] })).toMatchObject({
    serviceIds: [],
  });
  expect(await check('put', staff + '/languages', { languages: [] })).toMatchObject({
    languages: [],
  });
});

it('covers empty and populated schedules, available slots, special hours and leave', async () => {
  await createPair();
  const hours = staff + '/working-hours';
  const override = hours + '/overrides/{date}';
  const leave = staff + '/time-off';
  const date = addDays(localToday(Date.now(), 'Europe/Warsaw'), 7);
  ids.date = date;
  const query = { serviceId: ids.serviceId, staffId: ids.staffId, from: date, to: date };
  expect(await check('get', hours)).toMatchObject({ weekly: [], overrides: [] });
  expect(await check('get', '/availability', query)).toMatchObject({ slots: [] });
  const intervals = [{ start: '09:00', end: '10:00' }];
  const days = [{ weekday: isoWeekday(date), intervals }];
  expect(await check('put', hours, { days })).toMatchObject({ weekly: days });
  const slots = await check('get', '/availability', query);
  expect(slots.slots[0]).toMatchObject({
    date,
    time: '09:00',
    staffIds: [ids.staffId],
    discountPercent: null,
  });
  const special = [{ start: '11:00', end: '12:00' }];
  const changed = await check('put', override, { intervals: special });
  expect(changed.overrides).toEqual([{ date, intervals: special }]);
  expect(await check('get', hours)).toEqual(changed);
  await check('delete', override);
  expect(await check('get', hours)).toMatchObject({ overrides: [] });
  expect(await check('get', leave)).toEqual([]);
  const period = { start: date + 'T09:00', end: date + 'T10:00' };
  for (const note of [undefined, 'Training']) {
    const absence = await check('post', leave, { ...period, note });
    ids.timeOffId = absence.id;
    expect(absence).toMatchObject({ ...period, note: note ?? null });
    expect(await check('get', leave)).toEqual([absence]);
    expect(await check('get', '/availability', query)).toMatchObject({ slots: [] });
    await check('delete', leave + '/{timeOffId}');
  }
  expect(await check('get', leave)).toEqual([]);
  expect(await check('put', hours, { days: [] })).toMatchObject({ weekly: [] });
});

it('distinguishes zero price and custom duration from reset to service defaults', async () => {
  await createPair();
  const { staffId, serviceId } = ids;
  const empty = { prices: [], durations: [] };
  expect(await check('get', '/staff-prices')).toEqual(empty);
  const prices = [{ staffId, priceGrosze: 0 }];
  const durations = [{ staffId, durationMinutes: 45 }];
  expect(await check('put', service + '/staff-prices', { prices })).toEqual({
    prices: [{ serviceId, ...prices[0] }],
    durations: [],
  });
  const both = await check('put', service + '/staff-durations', { durations });
  expect(both).toEqual({
    prices: [{ serviceId, ...prices[0] }],
    durations: [{ serviceId, ...durations[0] }],
  });
  expect(await check('get', '/staff-prices')).toEqual(both);
  expect(
    await check('put', service + '/staff-prices', { prices: [{ staffId, priceGrosze: null }] }),
  ).toEqual({ ...both, prices: [] });
  expect(
    await check('put', service + '/staff-durations', {
      durations: [{ staffId, durationMinutes: null }],
    }),
  ).toEqual(empty);
  expect(await check('get', '/staff-prices')).toEqual(empty);
});

it('returns targeted happy hours and unrestricted last-minute discounts, then clears both', async () => {
  await createPair();
  const path = '/happy-hours';
  expect(await check('get', path)).toEqual({ rules: [] });
  const hours = {
    weekdays: [1],
    start: '10:00',
    end: '12:00',
    discountPercent: 10,
    staffIds: [ids.staffId],
    serviceIds: [ids.serviceId],
  };
  const late = { kind: 'lastMinute', lastMinuteHours: 2, discountPercent: 15 };
  const result = await check('put', path, { rules: [hours, late] });
  expect(result.rules).toMatchObject([
    { ...hours, kind: 'hours', lastMinuteHours: null },
    { ...late, staffIds: [], serviceIds: [] },
  ]);
  expect(await check('get', path)).toEqual(result);
  expect(await check('put', path, { rules: [] })).toEqual({ rules: [] });
  expect(await check('get', path)).toEqual({ rules: [] });
});
