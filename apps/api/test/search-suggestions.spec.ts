import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registeredResponseSchema } from '../src/common/openapi';
import { VocabularyService } from '../src/search/vocabulary.service';
import { createTestApp, resetState, type TestContext } from './helpers';
import { makeSalon } from './search-fixture';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
  ctx.app.get(VocabularyService).maxAgeMs = 0;
});
afterAll(async () => {
  await ctx.app.close();
});

const suggest = async (q: string) => {
  const res = await ctx.http().post('/v1/public/offers/suggestions').send({ q }).expect(200);
  const shape = registeredResponseSchema('SearchSuggestions').safeParse(res.body);
  expect(shape.error?.issues ?? []).toEqual([]);
  return res.body;
};
const search = async (body: object) =>
  (await ctx.http().post('/v1/public/offers/search').send(body).expect(200)).body;

describe('suggestions while typing (owner 02.01.2027)', () => {
  beforeEach(async () => {
    await resetState(ctx);
    await makeSalon(ctx, {
      name: 'GESTALT BARBERSHOP',
      addressLine: 'ul. Łopuszańska 57',
      services: {
        Broda: { price: 8000 },
        'Strzyżenie męskie': { price: 14000 },
        'Strzyżenie kręconych włosów': { price: 18000 },
      },
      staff: [
        {
          name: 'Nazar',
          does: { Broda: null, 'Strzyżenie męskie': null },
          specialties: ['barber'],
          skills: ['curly_hair'],
        },
        { name: 'Ilya', does: { 'Strzyżenie męskie': null, 'Strzyżenie kręconych włosów': null } },
        { name: 'Nazar Były', does: { Broda: null }, active: false },
      ],
    });
    await makeSalon(ctx, {
      name: 'Studio Nazaret',
      services: { 'strzyżenie  męskie ': { price: 9000 } },
      staff: [{ name: 'Ola', does: { 'strzyżenie  męskie ': null } }],
    });
    await makeSalon(ctx, {
      name: 'Nazar zamknięty',
      online: false,
      services: { 'Strzyżenie damskie': { price: 9000 } },
      staff: [{ name: 'Nazar', does: { 'Strzyżenie damskie': null } }],
    });
  });

  it('services as salons write them, with the skill of those who have it', async () => {
    const cuts = await suggest('strz');
    expect(cuts.services).toEqual([
      { q: 'Strzyżenie męskie', skills: [], specialists: 3 },
      { q: 'Strzyżenie kręconych włosów', skills: [], specialists: 1 },
    ]);
    const curly = await suggest('kręc');
    // A master of curly hair is a matter of haircuts: the beard is not suggested.
    expect(curly.services).toEqual([
      { q: 'Strzyżenie męskie', skills: ['curly_hair'], specialists: 1 },
      { q: 'Strzyżenie kręconych włosów', skills: [], specialists: 1 },
    ]);
    // The search may find more: a marked master whose haircut has another name.
    const totals = [];
    for (const { q, skills } of curly.services) totals.push((await search({ q, skills })).total);
    expect(totals).toEqual([1, 2]);
    expect((await suggest('кучерявые')).services).toEqual(curly.services);
    // The same without a suggestion: the card shows the haircut too.
    const typed = await search({ q: 'kręcone' });
    expect(
      typed.items.map((i: { specialistName: string; service: { name: string } }) => [
        i.specialistName,
        i.service.name,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['Nazar', 'Strzyżenie męskie'],
        ['Ilya', 'Strzyżenie kręconych włosów'],
      ]),
    );
    const chip = await search({ skills: ['curly_hair'] });
    expect(chip.total).toBe(1);
    expect(chip.items[0]).toMatchObject({
      matchedBy: 'any',
      service: { name: 'Strzyżenie męskie' },
    });
  });

  it('specialists and salons that take bookings', async () => {
    const res = await suggest('naz');
    expect(res.services).toEqual([]);
    expect(res.specialists).toMatchObject([
      { name: 'Nazar', salonName: 'GESTALT BARBERSHOP', photoUrl: null, specialties: ['barber'] },
    ]);
    expect(res.salons.map((s: { name: string }) => s.name)).toEqual(['Studio Nazaret']);
    expect((await suggest('gestalt łopuszańska')).salons).toHaveLength(1);
    // A street alone is an address, not a salon.
    expect((await suggest('łopuszańska')).salons).toEqual([]);
    // Signs of a pattern are only letters.
    expect(await suggest('%%')).toEqual({
      services: [],
      specialists: [],
      salons: [],
      correctedQuery: null,
    });
  });

  it('a typing mistake, only when nothing is written so', async () => {
    const res = await suggest('stryzenie');
    expect(res.correctedQuery).toBe('strzyżenie');
    expect(res.services[0].q).toBe('Strzyżenie męskie');
    expect((await suggest('gestlat')).salons).toMatchObject([{ name: 'GESTALT BARBERSHOP' }]);
    expect((await suggest('nazar')).correctedQuery).toBeNull();
    expect((await suggest('qwertyuiop')).correctedQuery).toBeNull();
  });
});
