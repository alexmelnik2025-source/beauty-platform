import { describe, expect, it } from 'vitest';
import {
  anySalon,
  MARKED,
  PLAIN,
  plain,
  searchWords,
  stemPattern,
} from '../src/scheduling/search-words';

/** The kinds of specialists the words lead to; "service" when only a service can tell. */
const meant = (q: string) =>
  searchWords(q).map((w) => (w.stems.length ? w.specialties.join('+') || 'service' : w.text));

describe('what a client looks for, in any language', () => {
  it.each([
    ['barber', 'Барбершоп barber BARBERSHOP барбер berber barbier barbería barbearia barbiere'],
    ['barber', 'broda борода beard barba sakal rasage golenie męskie чоловіча мужская herren'],
    [
      'hairdresser+barber',
      'fryzjer strzyżenie włosy стрижка волосы парикмахерская перукарня зачіска цырульня hair haircut hairdresser',
    ],
    [
      'hairdresser+barber',
      'peluquería pelo cabello coiffeur cheveux Friseur Haare Haarschnitt parrucchiere capelli cabeleireiro cabelo kuaför saç flokë parukeri',
    ],
    [
      'nails',
      'paznokcie nail nails manicure pedicure ногти ноготки маникюр нігті манікюр пазногці uñas ongles manucure Nägel unghie unhas tırnak manikür thonj',
    ],
    [
      'cosmetologist',
      'kosmetyczka косметолог cosmetologist esthéticienne estética Kosmetik cosmetica kozmetik facial',
    ],
    [
      'brows_lashes',
      'brwi rzęsy брови ресницы вії eyebrows lashes cejas pestañas sourcils cils Augenbrauen Wimpern sopracciglia ciglia sobrancelhas cílios kaş kirpik vetulla qerpikë',
    ],
    [
      'makeup',
      'makijaż макияж макіяж makeup maquillaje maquillage Schminken trucco maquiagem makyaj',
    ],
    ['massage', 'masaż массаж масаж massage masaje Massage massaggio massagem masaj masazh'],
    [
      'service',
      'depilacja депиляция Haarentfernung epilation ceretta koloryzacja окрашивание tattoo',
    ],
  ])('%s', (kind, words) => {
    const wrong = words
      .split(' ')
      .filter((word) => meant(word)[0] !== kind)
      .map((word) => `${word} → ${meant(word)[0]}`);
    expect(wrong).toEqual([]);
  });

  it('understands Lithuanian, with and without its letters', () => {
    expect(meant('kirpykla barzda nagai blakstienos makiažas masažas')).toEqual([
      'hairdresser+barber',
      'barber',
      'nails',
      'brows_lashes',
      'makeup',
      'massage',
    ]);
    expect(meant('plaukų dažymas')).toEqual(['hairdresser+barber', 'service']);
    expect(plain('ąčęėįšųūž')).toBe('aceeisuuz');
    expect([...MARKED]).toHaveLength([...PLAIN].length);
  });

  it.each([
    ['nl', 'kapper baard nagels wenkbrauwen visagie massage ontharen'],
    ['da', 'frisør skæg negle øjenbryn makeup massage hårfjerning'],
    ['sv', 'frisör skägg naglar ögonbryn smink massage vaxning'],
    ['fi', 'kampaamo parturi kynnet ripset meikki hieronta vahaus'],
    ['et', 'juuksur habemeajaja küüned ripsmed jumestus massaaž karvaeemaldus'],
    ['lv', 'frizieris bārddzinis nagi uzacis grims masāža vaksācija'],
    ['cs', 'kadeřnictví holič nehty obočí líčení masáž depilace'],
    ['sk', 'kaderníctvo holič nechty mihalnice líčenie masáž depilácia'],
    ['sl', 'frizerstvo brivec nohti trepalnice ličenje masaža depilacija'],
    ['hr', 'frizer brijač nokti obrve šminkanje masaža depilacija'],
    ['ro', 'coafor barbă unghii sprâncene machiaj masaj epilare'],
    ['hu', 'fodrász borbély köröm szempilla smink masszázs szőrtelenítés'],
    ['bg', 'фризьор бръснар нокти мигли грим масаж епилация'],
    ['el', 'κομμωτήριο μπαρμπέρης νύχια φρύδια μακιγιάζ μασάζ αποτρίχωση'],
  ])('understands the same trades in %s', (_language, words) => {
    expect(meant(words).sort()).toEqual(
      [
        'hairdresser+barber',
        'barber',
        'nails',
        'brows_lashes',
        'makeup',
        'massage',
        'service',
      ].sort(),
    );
  });

  it('understands a word that is still being typed, but not a mere beginning', () => {
    expect(meant('маникю')).toEqual(['nails']);
    expect(meant('barb')).toEqual(['barber']);
    expect(meant('fryz')).toEqual(['hairdresser+barber']);
    expect(meant('bar')).toEqual(['bar']);
    expect(meant('ma')).toEqual(['ma']);
  });

  it('leaves names, cities and streets alone', () => {
    for (const word of [
      'gestalt',
      'warszawa',
      'Łopuszańska',
      'Barbara',
      'Mokotów',
      'Kasia',
      'Brown',
      'Kasprzaka',
    ])
      expect(meant(word), word).toEqual([plain(word)]);
    expect(meant('salon anna')).toEqual(['salon', 'anna']);
  });

  it('drops the words around a trade', () => {
    expect(meant('hair salon near me')).toEqual(['hairdresser+barber']);
    expect(meant('салон красоты маникюр Warszawa')).toEqual(['nails', 'warszawa']);
    expect(meant('Nagelstudio in der Nähe')).toEqual(['nails']);
    expect(anySalon('Салон красоты')).toBe(true);
    expect(anySalon('beauty salon')).toBe(true);
    expect(anySalon('salon anna')).toBe(false);
    expect(anySalon('in')).toBe(false);
  });

  it('builds a pattern PostgreSQL can read, from letters only', () => {
    expect([...MARKED]).toHaveLength([...PLAIN].length);
    expect(new Set(MARKED).size).toBe([...MARKED].length);
    for (const { stems } of searchWords('barber hair nail facial brow makeup massage'))
      for (const { text } of stems) expect(text).toMatch(/^[a-zа-яіїєўёьα-ω'-]+$/);
    expect(stemPattern([{ text: "men's", whole: true }])).toContain('men.s(');
  });
});
