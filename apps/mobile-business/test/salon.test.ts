import { describe, expect, it } from 'vitest';
import { ApiError, type Location } from '../src/api';
import {
  formatCoordinates,
  placeholders,
  maySeeSalon,
  parseCoordinates,
  SLOT_STEPS,
  salonChanges,
  salonForm,
  saveProblem,
  toggleDrink,
} from '../src/salon';

const salon = (over: Partial<Location> = {}) =>
  ({
    id: 'loc-1',
    organizationId: 'org-1',
    name: 'Gestalt Barbershop',
    slug: 'gestalt',
    country: 'PL',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    addressLine: 'ul. Józefa Bema 91',
    city: 'Warszawa',
    postalCode: '01-233',
    phone: '+48221234567',
    email: null,
    description: null,
    onlineBookingEnabled: false,
    minLeadMinutes: 60,
    bookingHorizonDays: 60,
    clientCancelDeadlineMinutes: 120,
    slotStepMinutes: 15,
    askMood: true,
    askDrink: true,
    drinks: ['coffee', 'water'],
    askNote: false,
    latitude: null,
    longitude: null,
    languages: ['pl'],
    version: 3,
    ...over,
  }) as Location;

describe('salonForm', () => {
  it('starts with the salon as saved, empty texts for what is not set', () => {
    expect(salonForm(salon({ phone: null }))).toEqual({
      settlementMode: 'managers',
      countCash: false,
      name: 'Gestalt Barbershop',
      addressLine: 'ul. Józefa Bema 91',
      city: 'Warszawa',
      state: '',
      postalCode: '01-233',
      phone: '',
      description: '',
      onlineBookingEnabled: false,
      minLeadMinutes: '60',
      bookingHorizonDays: '60',
      clientCancelDeadlineMinutes: '120',
      slotStepMinutes: 15,
      handyTimesFirst: false,
      askMood: true,
      askDrink: true,
      drinks: ['coffee', 'water'],
      drinkMenu: [],
      askNote: false,
      coordinates: '',
      languages: ['pl'],
      country: 'PL',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      bookingTerms: '',
      privacyPolicy: '',
    });
  });
});

describe('salonChanges', () => {
  it('sends nothing when nothing changed (spaces around do not count)', () => {
    const form = { ...salonForm(salon()), name: '  Gestalt Barbershop ' };
    expect(salonChanges(salon(), form)).toEqual({ changes: {} });
  });

  it('sends only what changed', () => {
    const form = {
      ...salonForm(salon()),
      city: 'Kraków',
      description: ' Strzyżemy od 2015 roku. ',
      onlineBookingEnabled: true,
    };
    expect(salonChanges(salon(), form)).toEqual({
      changes: {
        city: 'Kraków',
        description: 'Strzyżemy od 2015 roku.',
        onlineBookingEnabled: true,
      },
    });
  });

  it("adds the salon's country code to a phone typed without one", () => {
    const form = { ...salonForm(salon()), phone: '600 100 200' };
    expect(salonChanges(salon(), form)).toEqual({ changes: { phone: '+48600100200' } });
    const istanbul = salon({ timezone: 'Europe/Istanbul', phone: null });
    expect(salonChanges(istanbul, { ...salonForm(istanbul), phone: '532 123 45 67' })).toEqual({
      changes: { phone: '+905321234567' },
    });
  });

  it('an empty phone and an empty description remove them', () => {
    const saved = salon({ description: 'Stary opis' });
    expect(salonChanges(saved, { ...salonForm(saved), phone: ' ', description: '' })).toEqual({
      changes: { phone: null, description: '' },
    });
  });

  it.each([
    ['name', 100, 'name'],
    ['addressLine', 200, 'address'],
    ['city', 100, 'city'],
  ] as const)('checks the trimmed length of %s', (field, limit, problem) => {
    const saved = salon();
    const form = salonForm(saved);
    const value = 'Ł'.repeat(limit);
    expect(salonChanges(saved, { ...form, [field]: ` ${value} ` })).toEqual({
      changes: { [field]: value },
    });
    expect(salonChanges(saved, { ...form, [field]: value + 'ą' })).toEqual({ problem });
  });

  it.each(['+0123456789', '+1234567890123456', '600 100 ABC', 'salon@'])(
    'rejects an invalid phone %s before saving changes',
    (phone) => {
      const saved = salon();
      expect(salonChanges(saved, { ...salonForm(saved), city: 'Łódź', phone })).toEqual({
        problem: 'phone',
      });
    },
  );

  it('saves an address change without resubmitting a malformed stored email', () => {
    const saved = salon({ email: 'salon@' });
    expect(salonChanges(saved, { ...salonForm(saved), addressLine: 'ul. Łąkowa 2' })).toEqual({
      changes: { addressLine: 'ul. Łąkowa 2' },
    });
  });

  it('saves a street without a house number and keeps an explicit foreign calling code', () => {
    const saved = salon({ timezone: 'America/Toronto' });
    const form = {
      ...salonForm(saved),
      addressLine: '  Rynek Starego Miasta ',
      phone: '+1 416 555 0123',
    };
    expect(salonChanges(saved, form)).toEqual({
      changes: { addressLine: 'Rynek Starego Miasta', phone: '+14165550123' },
    });
    expect(salonChanges(saved, { ...salonForm(saved), phone: '600 100 200' })).toEqual({
      changes: { phone: '+48600100200' },
    });
  });

  it('names what is missing or wrong, as the server would', () => {
    const form = salonForm(salon());
    expect(salonChanges(salon(), { ...form, name: ' ' })).toEqual({ problem: 'name' });
    expect(salonChanges(salon(), { ...form, addressLine: '' })).toEqual({ problem: 'address' });
    expect(salonChanges(salon(), { ...form, city: '' })).toEqual({ problem: 'city' });
    expect(salonChanges(salon(), { ...form, postalCode: '1' })).toEqual({ problem: 'postalCode' });
    expect(salonChanges(salon(), { ...form, phone: '12' })).toEqual({ problem: 'phone' });
  });
});

describe('salonChanges — booking rules (task 319)', () => {
  it('sends only the rules that changed, as numbers', () => {
    const form = {
      ...salonForm(salon()),
      minLeadMinutes: ' 30 ',
      bookingHorizonDays: '90',
      slotStepMinutes: 30,
    };
    expect(salonChanges(salon(), form)).toEqual({
      changes: { minLeadMinutes: 30, bookingHorizonDays: 90, slotStepMinutes: 30 },
    });
  });

  it('sends which times come first only when it changed; a salon without the choice has it off', () => {
    const form = salonForm(salon());
    expect(form.handyTimesFirst).toBe(false);
    expect(salonChanges(salon(), { ...form, handyTimesFirst: true })).toEqual({
      changes: { handyTimesFirst: true },
    });
    const on = { ...salon(), handyTimesFirst: true };
    expect(salonChanges(on, salonForm(on))).toEqual({ changes: {} });
    expect(salonChanges(on, { ...salonForm(on), handyTimesFirst: false })).toEqual({
      changes: { handyTimesFirst: false },
    });
  });

  it('allows 0 minutes (book and change until the last moment) and a whole week', () => {
    const form = {
      ...salonForm(salon()),
      minLeadMinutes: '0',
      clientCancelDeadlineMinutes: '10080',
    };
    expect(salonChanges(salon(), form)).toEqual({
      changes: { minLeadMinutes: 0, clientCancelDeadlineMinutes: 10080 },
    });
  });

  it('names a rule outside what the server allows', () => {
    const form = salonForm(salon());
    expect(salonChanges(salon(), { ...form, minLeadMinutes: '' })).toEqual({ problem: 'lead' });
    expect(salonChanges(salon(), { ...form, minLeadMinutes: '10081' })).toEqual({
      problem: 'lead',
    });
    expect(salonChanges(salon(), { ...form, minLeadMinutes: '1.5' })).toEqual({ problem: 'lead' });
    expect(salonChanges(salon(), { ...form, bookingHorizonDays: '0' })).toEqual({
      problem: 'horizon',
    });
    expect(salonChanges(salon(), { ...form, bookingHorizonDays: '366' })).toEqual({
      problem: 'horizon',
    });
    expect(salonChanges(salon(), { ...form, clientCancelDeadlineMinutes: '-5' })).toEqual({
      problem: 'deadline',
    });
  });

  it('offers the steps the server accepts', () => {
    expect([...SLOT_STEPS]).toEqual([5, 10, 15, 30]);
  });
});

describe('salonChanges — questions on booking (task 320)', () => {
  it('sends only the questions that changed', () => {
    const form = { ...salonForm(salon()), askMood: false, askNote: true };
    expect(salonChanges(salon(), form)).toEqual({ changes: { askMood: false, askNote: true } });
  });

  it('sends the drinks only when the set changed, not the order', () => {
    const reordered = { ...salonForm(salon()), drinks: ['water', 'coffee'] as const };
    expect(salonChanges(salon(), { ...reordered, drinks: [...reordered.drinks] })).toEqual({
      changes: {},
    });
    const withTea = { ...salonForm(salon()), drinks: toggleDrink(['coffee', 'water'], 'tea') };
    expect(salonChanges(salon(), withTea)).toEqual({
      changes: { drinks: ['coffee', 'tea', 'water'] },
    });
  });
});

describe('salonChanges — place on the map (task 321)', () => {
  it('sends both numbers as pasted from Google Maps', () => {
    const form = { ...salonForm(salon()), coordinates: ' 52.23251, 20.95634 ' };
    expect(salonChanges(salon(), form)).toEqual({
      changes: { latitude: 52.23251, longitude: 20.95634 },
    });
  });

  it('sends nothing when the place is the same, and removes it when emptied', () => {
    const placed = salon({ latitude: 52.23251, longitude: 20.95634 });
    expect(salonForm(placed).coordinates).toBe('52.23251, 20.95634');
    expect(salonChanges(placed, salonForm(placed))).toEqual({ changes: {} });
    expect(salonChanges(placed, { ...salonForm(placed), coordinates: '' })).toEqual({
      changes: { latitude: null, longitude: null },
    });
  });

  it('names a place that is not two numbers in range', () => {
    const form = salonForm(salon());
    expect(salonChanges(salon(), { ...form, coordinates: '52.2' })).toEqual({
      problem: 'coordinates',
    });
    expect(salonChanges(salon(), { ...form, coordinates: '95, 20' })).toEqual({
      problem: 'coordinates',
    });
  });
});

describe('parseCoordinates / formatCoordinates', () => {
  it('reads a comma, a semicolon or spaces between the numbers', () => {
    expect(parseCoordinates('52.1;21.0')).toEqual({ latitude: 52.1, longitude: 21 });
    expect(parseCoordinates('52.1 21.0')).toEqual({ latitude: 52.1, longitude: 21 });
    expect(parseCoordinates('  ')).toBeNull();
    expect(parseCoordinates('abc, 21')).toBe('invalid');
    expect(formatCoordinates(null, 21)).toBe('');
  });
});

describe('salonChanges — languages at the salon (task 322)', () => {
  it('sends the languages only when the set changed', () => {
    const saved = salon({ languages: ['pl', 'en'] });
    expect(salonChanges(saved, { ...salonForm(saved), languages: ['en', 'pl'] })).toEqual({
      changes: {},
    });
    expect(salonChanges(saved, { ...salonForm(saved), languages: ['pl', 'uk', 'en'] })).toEqual({
      changes: { languages: ['pl', 'uk', 'en'] },
    });
    expect(salonChanges(saved, { ...salonForm(saved), languages: [] })).toEqual({
      changes: { languages: [] },
    });
  });
});

describe('salonChanges — country and currency (task 323)', () => {
  it('sends the time zone and the currency only when they changed', () => {
    const form = {
      ...salonForm(salon()),
      country: 'CZ',
      timezone: 'Europe/Prague',
      currency: 'CZK',
    };
    expect(salonChanges(salon(), form)).toEqual({
      changes: { country: 'CZ', timezone: 'Europe/Prague', currency: 'CZK' },
    });
    expect(salonChanges(salon(), salonForm(salon()))).toEqual({ changes: {} });
  });

  it('gives a phone typed without a code the code of the newly chosen country', () => {
    const form = { ...salonForm(salon()), timezone: 'Europe/Prague', phone: '601 123 456' };
    const checked = salonChanges(salon(), form);
    expect(checked).toMatchObject({ changes: { phone: '+420601123456' } });
  });
});

describe('salonChanges — terms and privacy (task 324)', () => {
  const written = salon({ bookingTerms: '# Regulamin', privacyPolicy: '# Prywatność' });

  it('sends a text only when it changed, an emptied one as empty', () => {
    expect(salonChanges(written, { ...salonForm(written), bookingTerms: '# Regulamin  ' })).toEqual(
      { changes: {} },
    );
    expect(
      salonChanges(written, { ...salonForm(written), bookingTerms: '# Regulamin\n\nNowy punkt' }),
    ).toEqual({ changes: { bookingTerms: '# Regulamin\n\nNowy punkt' } });
    expect(salonChanges(written, { ...salonForm(written), privacyPolicy: ' ' })).toEqual({
      changes: { privacyPolicy: '' },
    });
  });

  it.each(['123 456 32 18', '123-456-32-18'])(
    'keeps NIP %s as entered in the legal text',
    (nip) => {
      const template = 'Dane firmy: NIP {NIP}, KRS {KRS}.';
      const saved = salon({ bookingTerms: template });
      const bookingTerms = template.replace('{NIP}', nip);
      expect(placeholders(bookingTerms)).toEqual(['{KRS}']);
      expect(salonChanges(saved, { ...salonForm(saved), bookingTerms })).toEqual({
        changes: { bookingTerms },
      });
    },
  );

  it('starts empty when the salon has no texts yet and refuses a text over 50 000 characters', () => {
    expect(salonForm(salon({ bookingTerms: null }))).toMatchObject({ bookingTerms: '' });
    expect(
      salonChanges(salon(), { ...salonForm(salon()), privacyPolicy: 'a'.repeat(50_001) }),
    ).toEqual({ problem: 'legalTooLong' });
  });
});

describe('placeholders', () => {
  it('lists each {FIELD} still to fill in once, in order', () => {
    expect(placeholders('Firma {NAZWA_FIRMY}, KRS {KRS}', 'NIP {NIP}, {KRS}')).toEqual([
      '{NAZWA_FIRMY}',
      '{KRS}',
      '{NIP}',
    ]);
    expect(placeholders('# Regulamin', '')).toEqual([]);
  });
});

describe('toggleDrink', () => {
  it('ticks a drink in the order of the list and unticks it', () => {
    expect(toggleDrink([], 'water')).toEqual(['water']);
    expect(toggleDrink(['water'], 'coffee')).toEqual(['coffee', 'water']);
    expect(toggleDrink(['coffee', 'water'], 'coffee')).toEqual(['water']);
  });
});

describe('saveProblem', () => {
  it('tells apart missing terms, a change by someone else and the rest', () => {
    expect(saveProblem(new ApiError(422, 'x', 'LEGAL_TEXTS_REQUIRED'))).toBe('legalTexts');
    expect(saveProblem(new ApiError(409, 'x', 'VERSION_CONFLICT'))).toBe('changedMeanwhile');
    expect(saveProblem(new ApiError(500, 'x'))).toBe('other');
    expect(saveProblem(new Error('offline'))).toBe('other');
  });
});

describe('maySeeSalon', () => {
  it('is for the owner and managers, not for specialists', () => {
    expect(maySeeSalon('owner')).toBe(true);
    expect(maySeeSalon('manager')).toBe(true);
    expect(maySeeSalon('staff')).toBe(false);
  });
});
