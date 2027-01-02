import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchTopic } from '../src/scheduling/search-words';
import { EmptySearchesService } from '../src/search/empty-searches.service';
import { createTestApp, resetState, type TestContext } from './helpers';
import { makeSalon, north, WARSAW } from './search-fixture';

let ctx: TestContext;
let empty: EmptySearchesService;
beforeAll(async () => {
  ctx = await createTestApp();
  empty = ctx.app.get(EmptySearchesService);
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
  await ctx.prisma.emptySearchDay.deleteMany();
});

const search = async (body: object) => {
  const res = await ctx.http().post('/v1/public/offers/search').send(body).expect(200);
  await empty.settled();
  return res.body;
};
const rows = () =>
  ctx.prisma.emptySearchDay.findMany({
    select: { city: true, service: true, count: true },
    orderBy: [{ city: 'asc' }, { service: 'asc' }],
  });
const salon = () =>
  makeSalon(ctx, {
    name: 'Salon Testowy',
    city: 'warszawa, Wola',
    services: { 'Strzyżenie męskie': { price: 10000 } },
    staff: [{ name: 'Adam', does: { 'Strzyżenie męskie': null }, specialties: ['barber'] }],
  });

describe('N99: searches without a result', () => {
  it('counts day, city and service, and nothing the client typed or where they stood', async () => {
    await salon();
    const near = north(3);
    const body = { q: 'manicure Jan Kowalski 600700800', near, radiusKm: 5 };
    expect((await search(body)).total).toBe(0);
    await search(body);
    await search({ q: 'masaż', near: north(300), radiusKm: 5 });
    await search({ q: 'Zzyzx Qwrtp' });
    expect(await rows()).toEqual([
      { city: '', service: 'massage', count: 1 },
      { city: '', service: 'other', count: 1 },
      { city: 'Warszawa', service: 'nails', count: 2 },
    ]);
    const columns = await ctx.prisma.$queryRaw<{ name: string }[]>`
      SELECT column_name AS name FROM information_schema.columns
      WHERE table_name = 'empty_search_day' ORDER BY 1`;
    expect(columns.map((c) => c.name)).toEqual(['city', 'count', 'day', 'service']);
  });

  it('does not count a search that found somebody, a later page or a search inside one salon', async () => {
    const { slug } = await salon();
    expect((await search({ q: 'strzyżenie', near: WARSAW, radiusKm: 5 })).total).toBe(1);
    await search({ q: 'strzyżenie', page: 2 });
    await search({ q: 'masaż', page: 2 });
    await search({ q: 'masaż', salon: slug });
    expect(await rows()).toEqual([]);
  });

  it('loses nothing when many search at once', async () => {
    await Promise.all(Array.from({ length: 12 }, () => search({ q: 'tatuaż' })));
    expect(await rows()).toEqual([{ city: '', service: 'tattoo', count: 12 }]);
  });

  it('gives no number under ten outside and keeps 24 months', async () => {
    const day = (text: string) => new Date(`${text}T00:00:00Z`);
    await ctx.prisma.emptySearchDay.createMany({
      data: [
        { day: day('2027-03-01'), city: 'Warszawa', service: 'nails', count: 6 },
        { day: day('2027-03-02'), city: 'Warszawa', service: 'nails', count: 4 },
        { day: day('2027-03-02'), city: 'Warszawa', service: 'massage', count: 9 },
        { day: day('2025-03-09'), city: 'Warszawa', service: 'nails', count: 50 },
        { day: day('2025-03-10'), city: 'Warszawa', service: 'nails', count: 50 },
      ],
    });
    expect(await empty.totals('2027-03-01', '2027-03-31')).toEqual([
      { city: 'Warszawa', service: 'nails', count: 10 },
    ]);
    expect(await empty.forget(Date.parse('2027-03-10T12:00:00Z'))).toBe(1);
    expect(await ctx.prisma.emptySearchDay.count()).toBe(4);
  });

  it.each([
    [{ q: 'стрижка кудрявых' }, 'curly_hair'],
    [{ q: 'broda' }, 'beard'],
    [{ q: 'haircut' }, 'haircut'],
    [{ q: 'koloryzacja' }, 'colouring'],
    [{ q: 'depilacja' }, 'depilation'],
    [{ specialty: 'nails' as const }, 'nails'],
    [{}, 'any'],
    [{ q: 'ul. Testowa 5, 600700800' }, 'other'],
  ])('%j is "%s"', (asked, topic) => {
    expect(searchTopic(asked)).toBe(topic);
  });
});
