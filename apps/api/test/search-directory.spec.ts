import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { offerWords } from '../src/scheduling/search-words';
import { typos, VocabularyService } from '../src/search/vocabulary.service';
import { createTestApp, resetState, type TestContext } from './helpers';
import { makeSalon } from './search-fixture';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestApp();
  // Each test has its own salons: the words are read again every time.
  const words = ctx.app.get(VocabularyService);
  words.maxAgeMs = 0;
});
afterAll(async () => {
  await ctx.app.close();
});
beforeEach(async () => {
  await resetState(ctx);
});

const find = async (query: Record<string, string>) =>
  (await ctx.http().get('/v1/public/locations').query(query).expect(200)).body;
const names = (body: { items: { name: string }[] }) => body.items.map((s) => s.name);

describe('salon directory: every condition is met by one specialist (owner 02.01.2027)', () => {
  it('a language and a trade of different people do not find the salon', async () => {
    const services = { Strzyżenie: { price: 12000 }, Manicure: { price: 9000 } };
    await makeSalon(ctx, {
      name: 'Dwoje',
      services,
      staff: [
        { name: 'Jan', does: { Strzyżenie: null }, specialties: ['barber'], languages: ['pl'] },
        { name: 'Olha', does: { Manicure: null }, specialties: ['nails'], languages: ['uk'] },
      ],
    });
    await makeSalon(ctx, {
      name: 'Jedna osoba',
      services,
      staff: [
        { name: 'Taras', does: { Strzyżenie: null }, specialties: ['barber'], languages: ['uk'] },
      ],
    });
    const both = await find({ language: 'uk', specialty: 'barber' });
    expect(names(both)).toEqual(['Jedna osoba']);
    expect(both.total).toBe(1);
    // The numbers on the chips say what a tap would find.
    expect(both.languageCounts).toMatchObject({ uk: 1, pl: 1 });
    expect(both.specialtyCounts).toMatchObject({ barber: 1, nails: 1 });
    expect(both.openNowCount).toBe(1);
    // The words too: the haircut is Jan's, the language is Olha's.
    expect(names(await find({ q: 'strzyżenie', language: 'uk' }))).toEqual(['Jedna osoba']);
    expect(names(await find({ language: 'uk' }))).toEqual(['Dwoje', 'Jedna osoba']);
  });

  it('a salon whose people chose no language still answers by its own old list', async () => {
    const old = await makeSalon(ctx, {
      name: 'Stara lista',
      services: { Strzyżenie: { price: 12000 } },
      staff: [{ name: 'Jan', does: { Strzyżenie: null }, specialties: ['barber'], languages: [] }],
    });
    await ctx.prisma.location.update({
      where: { id: old.locationId },
      data: { languages: ['en'] },
    });
    const res = await find({ language: 'en', specialty: 'barber' });
    expect(names(res)).toEqual(['Stara lista']);
    expect(res.languageCounts).toMatchObject({ en: 1, pl: 0 });
  });

  it('shows the price of the service looked for, not the cheapest of the salon', async () => {
    await makeSalon(ctx, {
      name: 'GESTALT BARBERSHOP',
      services: {
        'Strzyżenie męskie': { price: 14000 },
        Stylizacja: { price: 2000, category: 'Włosy' },
        Broda: { price: 8000 },
      },
      staff: [
        {
          name: 'Nazar',
          does: { 'Strzyżenie męskie': null, Stylizacja: null, Broda: null },
          specialties: ['barber'],
        },
        {
          name: 'Ilya',
          does: { 'Strzyżenie męskie': 12000, Stylizacja: null },
          specialties: ['barber'],
        },
      ],
    });
    const price = async (q?: string) => {
      const [salon] = (await find(q ? { q } : {})).items;
      return [salon.priceFromGrosze, salon.priceServiceName];
    };
    for (const q of ['strzyżenie', 'стрижка', 'haircut', 'strzyżenie męskie', "men's haircut"])
      expect(await price(q), q).toEqual([12000, 'Strzyżenie męskie']);
    for (const q of ['broda', 'beard', 'борода'])
      expect(await price(q), q).toEqual([8000, 'Broda']);
    expect(await price('stylizacja')).toEqual([2000, 'Stylizacja']);
    // Naming no service: the salon's own "from" as before.
    for (const q of [undefined, 'gestalt', 'Warszawa', 'Ilya'])
      expect(await price(q), q).toEqual([2000, null]);
  });

  it('finds a salon by the name of a specialist, with the service and by a skill', async () => {
    await makeSalon(ctx, {
      name: 'Pierwszy',
      services: { Strzyżenie: { price: 12000 }, Manicure: { price: 9000 } },
      staff: [
        {
          name: 'Nazar',
          does: { Strzyżenie: null },
          skills: ['curly_hair'],
          specialties: ['barber'],
        },
        { name: 'Ola', does: { Manicure: null } },
        { name: 'Były', does: { Strzyżenie: null }, active: false },
      ],
    });
    await makeSalon(ctx, {
      name: 'Drugi',
      services: { Strzyżenie: { price: 10000 } },
      staff: [{ name: 'Nikola', does: { Strzyżenie: null }, specialties: ['barber'] }],
    });
    expect(names(await find({ q: 'Nazar' }))).toEqual(['Pierwszy']);
    expect(names(await find({ q: 'nazar strzyżenie' }))).toEqual(['Pierwszy']);
    expect(names(await find({ q: 'nazar manicure' }))).toEqual(['Pierwszy']);
    expect(names(await find({ q: 'Ola' }))).toEqual(['Pierwszy']);
    expect(names(await find({ q: 'Były' }))).toEqual([]);
    for (const q of [
      'strzyżenie męskie kręcone włosy',
      'мужская стрижка для кудрявых',
      'чоловіча стрижка кучеряве волосся',
      "men's haircut for curly hair in Warszawa",
      'Herrenhaarschnitt Locken',
    ])
      expect(names(await find({ q })), q).toEqual(['Pierwszy']);
  });

  it('puts typing mistakes right only when nothing is written as typed, and says so', async () => {
    await makeSalon(ctx, {
      name: 'GESTALT BARBERSHOP',
      services: { Strzyżenie: { price: 12000 }, Stylizacja: { price: 2000 } },
      staff: [{ name: 'Nazar', does: { Strzyżenie: null, Stylizacja: null } }],
    });
    await makeSalon(ctx, {
      name: 'Gestor',
      services: { Masaż: { price: 9000 } },
      staff: [{ name: 'Iga', does: { Masaż: null } }],
    });
    for (const [q, fixed, name] of [
      ['gestlat', 'gestalt', 'GESTALT BARBERSHOP'],
      ['stryzenie', 'strzyżenie', 'GESTALT BARBERSHOP'],
      ['Nazra', 'nazar', 'GESTALT BARBERSHOP'],
      ['stryzenie warszawa', 'strzyżenie warszawa', 'GESTALT BARBERSHOP'],
    ] as const) {
      const res = await find({ q });
      expect(names(res), q).toEqual([name]);
      expect(res.correctedQuery, q).toBe(fixed);
    }
    expect((await find({ q: 'stryzenie' })).items[0].priceFromGrosze).toBe(12000);
    const exact = await find({ q: 'gest' });
    expect(names(exact)).toEqual(['GESTALT BARBERSHOP', 'Gestor']);
    expect(exact.correctedQuery).toBeNull();
    for (const q of ['qwertyuiop', 'masaż nazar 99', 'xyz']) {
      const none = await find({ q });
      expect([none.total, none.correctedQuery], q).toEqual([0, null]);
    }
  });
});

describe('words', () => {
  const skills = (q: string) => offerWords(q).map((w) => w.skill);
  it('curly hair is understood in every language of the search', () => {
    const words = `kręcone loki кудрявые кучеряве кучаравыя curly curls kıvırcık kaçurrela garbanoti
      Locken bouclés rizado ricci cacheado cirtaini lokkis kudrnaté kučeravé krullen creț къдрава kovrčava
      kodrasti krøllet lockigt kiharat σγουρά göndör`;
    for (const word of words.split(/\s+/)) expect(skills(word), word).toEqual(['curly_hair']);
    expect(skills('kręc')).toEqual(['curly_hair']);
    expect(skills('nail art')).toEqual(['nail_art']);
    expect(skills('strzyżenie broda manicure nazar warszawa')).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
  it('counts letters added, dropped, changed and swapped', () => {
    expect(typos('gestlat', 'gestalt', 2)).toBe(1);
    expect(typos('stryzenie', 'strzyzenie', 2)).toBe(1);
    expect(typos('abc', 'abc', 1)).toBe(0);
    expect(typos('kot', 'pies', 1)).toBe(2);
  });
});
