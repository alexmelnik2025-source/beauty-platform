import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { searchWords } from '../src/locales/searchWords';
import { boundsOf, cameraAt, fitCamera, placePills, pointOnMap, type MapCamera } from '../src/map';
import {
  alertQuery,
  alternativeText,
  applyAlternative,
  cardSkills,
  countConditions,
  foundText,
  mergeOffers,
  NO_CONDITIONS,
  offerQuery,
  peopleText,
  priceChoices,
  priceLimitText,
  radiusChoices,
  radiusText,
  sameAlert,
  searchOfAlert,
  skillNames,
  subjectText,
  timeLabel,
  validateOffers,
  whenText,
  withCurrent,
  type Alternative,
  type Conditions,
  type Offer,
  type OfferSearch,
  type Reading,
  type SearchAlert,
} from '../src/offers';
import { HISTORY_MAX, parseHistory, rememberSearch } from '../src/searchHistory';

const words = searchWords.pl;
const pl: Reading = { words, locale: 'pl', timeZone: 'Europe/Warsaw', today: '2027-01-02' };
const usa: Reading = {
  words: searchWords.en,
  locale: 'en',
  timeZone: 'America/Chicago',
  today: '2027-01-02',
};
const evening: Conditions = {
  sort: 'soonest',
  date: '2027-01-02',
  fromMinute: 1020,
  maxPrice: { grosze: 20000, currency: 'PLN' },
  radiusKm: 5,
};
const place = { latitude: 52.2, longitude: 20.9 };
const shared = { languages: [], specialty: null, place, currency: 'PLN' };
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('the request', () => {
  it('sends only the conditions that were chosen', () => {
    expect(
      offerQuery(
        { text: 'broda', q: ' broda ' },
        NO_CONDITIONS,
        { ...shared, place: null },
        {
          perSalon: 2,
          pageSize: 20,
        },
      ),
    ).toEqual({ q: 'broda', sort: 'soonest', perSalon: 2, pageSize: 20 });
    expect(
      offerQuery({ text: 'x', q: 'x', skills: ['fade'] }, evening, shared, {
        perSalon: 1,
        pageSize: 50,
      }),
    ).toEqual({
      q: 'x',
      skills: ['fade'],
      date: '2027-01-02',
      fromMinute: 1020,
      maxPriceGrosze: 20000,
      currency: 'PLN',
      near: place,
      radiusKm: 5,
      sort: 'soonest',
      perSalon: 1,
      pageSize: 50,
    });
  });

  it('never asks for a distance without a place, and a part of the map replaces the distance', () => {
    const lost = offerQuery(
      { text: 'x', q: 'x' },
      { ...evening, sort: 'distance' },
      { ...shared, place: null },
      { perSalon: 2, pageSize: 20 },
    );
    expect(lost).not.toHaveProperty('radiusKm');
    expect(lost).not.toHaveProperty('near');
    expect(lost.sort).toBe('soonest');
    const bounds = { south: 1, west: 2, north: 3, east: 4 };
    const area = offerQuery({ text: 'x', q: 'x' }, { ...evening, bounds }, shared, {
      perSalon: 2,
      pageSize: 20,
    });
    expect(area.bounds).toEqual(bounds);
    expect(area).not.toHaveProperty('radiusKm');
  });

  it('puts prices in order within one currency', () => {
    const query = offerQuery({ text: 'x', q: 'x' }, { sort: 'price' }, shared, {
      perSalon: 2,
      pageSize: 20,
    });
    expect(query).toMatchObject({ sort: 'price', currency: 'PLN' });
    expect(query).not.toHaveProperty('maxPriceGrosze');
  });

  it('asks for an alert with the same conditions, only with a day, without the order', () => {
    const query = offerQuery(
      { text: 'x', q: 'x' },
      { ...evening, maxPrice: undefined, sort: 'price' },
      shared,
      {
        perSalon: 2,
        page: 1,
        pageSize: 20,
      },
    );
    expect(alertQuery(query)).toEqual({
      q: 'x',
      date: '2027-01-02',
      fromMinute: 1020,
      near: place,
      radiusKm: 5,
    });
    expect(alertQuery({ ...query, date: undefined })).toBeNull();
  });
});

describe('the words of the conditions', () => {
  it('reads as on the pictures', () => {
    expect(whenText(evening, pl)).toBe('Dziś po 17:00');
    expect(whenText({ sort: 'soonest', date: '2027-01-03', toMinute: 720 }, pl)).toBe(
      'Jutro do 12:00',
    );
    expect(whenText({ sort: 'soonest', fromMinute: 720, toMinute: 1020 }, pl)).toBe('12:00–17:00');
    expect(whenText({ sort: 'soonest', date: '2027-01-02', fromMinute: 930 }, pl)).toBe(
      'Dziś od 15:30',
    );
    expect(whenText(NO_CONDITIONS, pl)).toBe('');
    expect(plain(priceLimitText({ grosze: 20000, currency: 'PLN' }, pl))).toBe('do 200 zł');
    expect(radiusText(5, pl)).toBe('do 5 km');
    expect(countConditions(evening, { languages: [], specialty: null })).toBe(3);
  });

  it('uses miles, dollars and the 12-hour clock in the USA', () => {
    expect(radiusChoices('America/Chicago').map((km) => radiusText(km, usa))).toEqual([
      'up to 1 mi',
      'up to 3 mi',
      'up to 5 mi',
    ]);
    expect(priceLimitText({ grosze: priceChoices('USD')[0]!, currency: 'USD' }, usa)).toContain(
      '$',
    );
    expect(whenText(evening, usa)).toMatch(/^Today after 5(:00)?\s?PM$/i);
  });

  it('keeps a value of the server that is not among the buttons', () => {
    expect(withCurrent([2, 5, 10], 8)).toEqual([2, 5, 8, 10]);
    expect(withCurrent([2, 5, 10], 5)).toEqual([2, 5, 10]);
  });

  it('leaves out skills this version does not know', () => {
    expect(skillNames(['curly_hair', 'new_skill', 'toString'], words)).toEqual(['Włosy kręcone']);
    expect(subjectText('Strzyżenie męskie', ['curly_hair'], words)).toBe(
      'Strzyżenie męskie, włosy kręcone',
    );
    expect(cardSkills({ skills: ['fade', 'kids', 'curly_hair'] }, ['curly_hair'])).toEqual([
      'curly_hair',
    ]);
    expect(cardSkills({ skills: ['fade', 'kids', 'curly_hair'] }, undefined)).toEqual([
      'fade',
      'kids',
    ]);
  });

  it('says "over" when not everybody could be looked at, and counts people in Polish', () => {
    expect(foundText({ total: 3, totalIsComplete: true }, words)).toBe('Znaleziono: 3');
    expect(foundText({ total: 3, totalIsComplete: false }, words)).toBe('Znaleziono: ponad 3');
    expect([1, 2, 5].map((n) => peopleText(n, true, 'pl', words))).toEqual([
      '1 specjalista',
      '2 specjalistów',
      '5 specjalistów',
    ]);
    expect(peopleText(2, false, 'pl', words)).toBe('2+ specjalistów');
  });

  it('names the day on a time unless it is today or the day that was asked for', () => {
    const time = {
      start: '',
      date: '2027-01-03',
      time: '10:00',
      priceGrosze: 1,
      discountPercent: null,
    };
    expect(timeLabel(time, undefined, pl)).toBe('Jutro 10:00');
    expect(timeLabel(time, '2027-01-03', pl)).toBe('10:00');
    expect(timeLabel({ ...time, date: '2027-01-02' }, undefined, pl)).toBe('10:00');
  });
});

describe('an empty search', () => {
  const subject = { text: 'x', q: 'x', skills: ['curly_hair' as const] };
  const t = DICTIONARIES.pl;
  const names = {
    language: t.catalog.filterLanguage,
    anyLanguage: t.catalog.allLanguages,
    kind: t.catalog.filterKind,
    anyKind: t.catalog.allKinds,
    spoken: t.spoken,
  };
  const text = (condition: Alternative['condition'], change: Alternative['change']) =>
    plain(
      alternativeText(
        { condition, change, specialists: 1, countIsComplete: true },
        evening,
        subject,
        pl,
        names,
      ),
    );

  it('names the one change as on the picture', () => {
    expect(text('date', { date: '2027-01-03' })).toBe('Jutro po 17:00');
    expect(text('time', { fromMinute: 930 })).toBe('Dziś od 15:30');
    expect(text('time', { fromMinute: null, toMinute: null })).toBe('Dziś');
    expect(text('radius', { radiusKm: 8 })).toBe('Do 8 km');
    expect(text('price', { maxPriceGrosze: 22000 })).toBe('Do 220 zł');
    expect(text('language', { language: [] })).toBe('Wszystkie języki');
    expect(text('specialty', { specialty: null })).toBe('Kategoria: wszystkie');
    expect(text('skills', { skills: [] })).toBe('Bez warunku: Włosy kręcone');
  });

  it('puts the change over the same search', () => {
    expect(applyAlternative(subject, evening, { fromMinute: null }, words).conditions).toEqual({
      sort: 'soonest',
      date: '2027-01-02',
      maxPrice: { grosze: 20000, currency: 'PLN' },
      radiusKm: 5,
    });
    expect(
      applyAlternative(subject, evening, { maxPriceGrosze: 22000 }, words).conditions.maxPrice,
    ).toEqual({ grosze: 22000, currency: 'PLN' });
    expect(applyAlternative(subject, evening, { skills: [] }, words).subject).toEqual({
      text: 'x',
      q: 'x',
      skills: [],
    });
    expect(
      applyAlternative(subject, evening, { language: [], specialty: null }, words),
    ).toMatchObject({ languages: [], specialty: null });
  });
});

describe('a search alert', () => {
  const alert: SearchAlert = {
    id: 'a',
    q: 'x',
    specialty: null,
    skills: [],
    language: [],
    date: '2027-01-02',
    fromMinute: 1020,
    toMinute: null,
    maxPriceGrosze: null,
    currency: null,
    specialist: null,
    salon: null,
    status: 'waiting',
    createdAt: '',
    notifiedAt: null,
  };
  const query = { q: 'x', date: '2027-01-02', fromMinute: 1020 };
  it('is known again only when nothing about it is hidden', () => {
    expect(sameAlert(alert, query)).toBe(true);
    expect(sameAlert({ ...alert, status: 'notified' }, query)).toBe(false);
    expect(sameAlert(alert, { ...query, fromMinute: 720 })).toBe(false);
    for (const other of [{ staffId: 's' }, { salon: 's' }, { radiusKm: 5 }])
      expect(sameAlert(alert, { ...query, ...other })).toBe(false);
    const one = {
      ...alert,
      specialist: { id: 's', name: 'Anna' },
      salon: { slug: 'b', name: 'B' },
    };
    expect(sameAlert(one, query)).toBe(false);
    expect(sameAlert(one, { ...query, staffId: 's', salon: 'b' })).toBe(true);
  });
  it('opens its own search', () => {
    expect(searchOfAlert({ ...alert, skills: ['fade'] }, words)).toMatchObject({
      subject: { text: 'x, fade', q: 'x', skills: ['fade'] },
      conditions: { date: '2027-01-02', fromMinute: 1020 },
    });
  });
  it('opens the search of one specialist or inside one salon as it was', () => {
    const salon = { slug: 'studio', name: 'Studio' };
    const specialist = { id: 's', name: 'Anna' };
    expect(searchOfAlert({ ...alert, q: null, specialist, salon }, words)).toMatchObject({
      subject: { text: 'Anna', staffId: 's' },
      conditions: { date: '2027-01-02', salon },
    });
  });
});

describe('the history', () => {
  it('keeps the newest five, each once', () => {
    let list = parseHistory(null);
    for (const text of ['a', 'b', 'c', 'B', 'd', 'e', 'f'])
      list = rememberSearch(list, { text, q: text });
    expect(list.map(({ text }) => text)).toEqual(['f', 'e', 'd', 'B', 'c']);
    expect(list).toHaveLength(HISTORY_MAX);
  });
  it('reads only what it can use', () => {
    expect(parseHistory('not json')).toEqual([]);
    expect(
      parseHistory(
        JSON.stringify([null, { text: ' ' }, { text: 'GESTALT', q: 'GESTALT', near: 1 }]),
      ),
    ).toEqual([{ text: 'GESTALT', q: 'GESTALT' }]);
  });
});

describe('the results', () => {
  const offer = {
    staffId: 's',
    service: { id: 'v' },
    salon: { slug: 'g' },
    times: [],
  } as unknown as Offer;
  it('shows a card once when it moved between two pages', () => {
    const other = { ...offer, staffId: 't' };
    expect(mergeOffers([offer, other], [offer])).toEqual([offer, other]);
  });
  it('rejects an incomplete answer instead of showing nobody', () => {
    const answer = { items: [offer], total: 1, page: 1, pageCount: 1 } as unknown as OfferSearch;
    expect(validateOffers(answer)).toBe(answer);
    for (const broken of [{}, { ...answer, items: undefined }, { ...answer, total: undefined }])
      expect(() => validateOffers(broken as OfferSearch)).toThrow(TypeError);
  });
});

describe('the map of the results', () => {
  const warsaw = { latitude: 52.2, longitude: 20.9 };
  const camera = cameraAt(warsaw, 13) as MapCamera;

  it('finds the ground under the part of the screen that is seen', () => {
    const box = boundsOf(camera, 390, 700, { top: 180, bottom: 56 });
    const corner = pointOnMap({ latitude: box.north, longitude: box.west }, camera, 390, 700);
    expect(corner.x).toBeCloseTo(0, 0);
    expect(corner.y).toBeCloseTo(180, 0);
    const other = pointOnMap({ latitude: box.south, longitude: box.east }, camera, 390, 700);
    expect(other.x).toBeCloseTo(390, 0);
    expect(other.y).toBeCloseTo(644, 0);
    const world = boundsOf({ ...camera, zoom: 0 }, 2000, 2000);
    expect(world.west).toBe(-180);
    expect(world.east).toBe(180);
    expect(world.north).toBeLessThanOrEqual(90);
  });

  it('fits the salons between the chips and the card', () => {
    const points = [
      { latitude: 52.25, longitude: 20.85 },
      { latitude: 52.18, longitude: 21.05 },
    ];
    const fitted = fitCamera(points, 390, 700, { top: 200, bottom: 220 })!;
    for (const point of points) {
      const { x, y } = pointOnMap(point, fitted, 390, 700);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(390);
      expect(y).toBeGreaterThanOrEqual(200);
      expect(y).toBeLessThanOrEqual(480);
    }
  });

  it('never puts one pill on another, and always shows the chosen one', () => {
    const size = { width: 70, height: 44 };
    const points = Array.from({ length: 12 }, () => ({ ...warsaw }));
    const { placed, hidden } = placePills(points, camera, 390, 700, size, points[11]);
    expect(placed[0]!.item).toBe(points[11]);
    expect(placed.length + hidden).toBe(12);
    expect(hidden).toBeGreaterThan(0);
    for (const a of placed)
      for (const b of placed)
        if (a !== b) expect(Math.abs(a.x - b.x) >= 70 || Math.abs(a.y - b.y) >= 44).toBe(true);
  });
});

it('has every word of the search in every language, with the same places for values', () => {
  expect(Object.keys(searchWords).sort()).toEqual([...LOCALES].sort());
  for (const [locale, all] of Object.entries(searchWords)) {
    const { skills, ...rest } = all;
    expect(Object.keys(rest), locale).toEqual(
      Object.keys(searchWords.pl).filter((k) => k !== 'skills'),
    );
    for (const [key, text] of Object.entries(rest)) {
      const usual = searchWords.pl[key as 'found'];
      expect(text.trim(), `${locale}/${key}`).not.toBe('');
      expect(text.match(/\{\w+\}/g) ?? [], `${locale}/${key}`).toEqual(
        usual.match(/\{\w+\}/g) ?? [],
      );
    }
    expect(
      Object.values(skills).every((name) => name.trim()),
      locale,
    ).toBe(true);
  }
});
