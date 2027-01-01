import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOCALES } from '../src/auth/auth.schemas';
import { formatWhen, renderAppointmentEmail } from '../src/booking/booking-templates';
import { shortWhen } from '../src/client-push/client-push.texts';
import { formatMoney } from '../src/common/currency';
import { addressText, clockText, isUsTimeZone, shortDate } from '../src/common/usa';
import { pushMessage } from '../src/push/push-texts';
import { renderNoShowRebook } from '../src/staff-alerts/no-show-offer';
import {
  renderWaitlistFreeEmail,
  renderWaitlistJoinedEmail,
} from '../src/waitlist/waitlist-templates';
import {
  createTestApp,
  expectError,
  LEGAL_TEXTS,
  LOCATION,
  resetState,
  signUp,
  type SignedInUser,
  type TestContext,
} from './helpers';

const US = {
  name: 'Main Street Barbers',
  addressLine: '123 Main St',
  city: 'Austin',
  country: 'US',
  postalCode: '78701',
  state: 'TX',
};
const NY = 'America/New_York';
// 5 January 2027, 3:30 PM in New York.
const AT = new Date('2027-01-05T20:30:00Z');

describe('dates, money and addresses of a US salon', () => {
  it('reads the American way in English and Spanish, in the time of the salon', () => {
    expect(formatWhen(AT, NY, 'en')).toBe('Tuesday, January 5, 2027 at 3:30 PM');
    expect(formatWhen(AT, 'Pacific/Honolulu', 'en')).toContain('10:30 AM');
    // Arizona has no summer time.
    expect(formatWhen(new Date('2027-07-05T20:30:00Z'), 'America/Phoenix', 'en')).toContain(
      '1:30 PM',
    );
    expect(formatWhen(AT, NY, 'es')).toMatch(/3:30.p/);
    expect(formatWhen(AT, NY, 'pl')).toContain('15:30');
    expect(formatWhen(AT, NY, 'ru')).toContain('15:30');
  });

  it('changes nothing for a salon in Europe', () => {
    for (const locale of LOCALES) {
      expect(formatWhen(AT, 'Europe/Warsaw', locale)).toMatch(/21[:.]30/);
      expect(clockText('15:30', 'en-GB', 'Europe/Warsaw')).toBe('15:30');
      expect(shortDate('2027-01-05', 'en-GB', 'Europe/Warsaw')).toBe('05.01');
    }
    expect(addressText(LOCATION)).toBe('ul. Puławska 1, 02-515 Warszawa');
  });

  it('knows the time zones of the USA and not of its neighbours', () => {
    for (const zone of [
      NY,
      'America/Chicago',
      'America/Denver',
      'America/Phoenix',
      'America/Los_Angeles',
      'America/Anchorage',
      'Pacific/Honolulu',
      'America/Indiana/Indianapolis',
      'America/Detroit',
    ])
      expect(isUsTimeZone(zone), zone).toBe(true);
    for (const zone of [
      'America/Toronto',
      'America/Mexico_City',
      'Europe/London',
      'America/Puerto_Rico_x',
    ])
      expect(isUsTimeZone(zone), zone).toBe(false);
  });

  it('writes dollars and the state', () => {
    expect(formatMoney(2000, 'USD', 'en')).toBe('$20.00');
    expect(formatMoney(2000, 'USD', 'es')).toMatch(/^(USD.|\$)20\.00$/);
    expect(formatMoney(2000, 'EUR', 'en')).toBe('€20.00');
    expect(addressText(US)).toBe('123 Main St, Austin, TX 78701');
  });

  it('says hours and days the American way in every kind of message', () => {
    const wait = {
      salonName: 'S',
      serviceName: 'Haircut',
      staffName: null,
      date: '2027-01-05',
      timeZone: NY,
    };
    expect(renderWaitlistFreeEmail('en', wait, ['09:15', '15:30'], 'https://x').text).toContain(
      'January 5. Free times: 9:15 AM, 3:30 PM',
    );
    expect(
      renderWaitlistJoinedEmail('en', { ...wait, window: '12:00–19:00' }, 'https://x').text,
    ).toContain('12:00 PM–7:00 PM');
    const missed = {
      name: 'Ann',
      date: '2027-01-05',
      time: '15:30',
      service: 'Haircut',
      salon: 'S',
      link: 'https://x',
    };
    const noShow = renderNoShowRebook('en', { ...missed, timeZone: NY });
    expect(noShow.subject + noShow.text).toContain('01/05/2027');
    const feed = {
      type: 'appointment.booked',
      appointmentId: null,
      data: { date: '2027-01-05', time: '15:30', customerName: 'Ann Lee' },
    };
    expect(pushMessage('en', feed, NY).body).toContain('01/05 3:30 PM');
    expect(pushMessage('pl', feed, NY).body).toContain('05.01 15:30');
    expect(pushMessage('en', feed).body).toContain('05.01 15:30');
    expect(shortWhen(AT, NY, 'en')).toContain('3:30 PM');
  });
});

describe('a salon in the USA', () => {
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
    const { body } = await ctx
      .http()
      .post('/v1/organizations')
      .set(owner.auth)
      .send({ name: 'Barbers', country: 'PL' })
      .expect(201);
    base = `/v1/organizations/${body.id}/locations`;
  });
  const open = (fields: object, status = 201) =>
    ctx
      .http()
      .post(base)
      .set(owner.auth)
      .send({ ...US, ...fields })
      .expect(status);

  it('opens with dollars, its own time zone and no shared Market', async () => {
    const { body } = await open({ timezone: 'America/Chicago' });
    expect(body).toMatchObject({
      country: 'US',
      state: 'TX',
      currency: 'USD',
      timezone: 'America/Chicago',
      clientShop: false,
    });
    expect((await open({})).body.timezone).toBe(NY);
  });

  it.each([
    [{ state: undefined }, 'state'],
    [{ state: null }, 'state'],
    [{ state: 'XX' }, 'state'],
  ])('asks for a real state: %j', async (fields, path) => {
    const res = await open(fields, 400);
    expectError(res.body, 'VALIDATION_ERROR');
    expect(JSON.stringify(res.body)).toContain(path);
  });

  it('shows the state to clients and forgets it when the salon moves to Poland', async () => {
    const { body: salon } = await open({ postalCode: '78701-1234' });
    const at = `${base}/${salon.id}`;
    const patch = async (fields: object, status = 200) => {
      const { body } = await ctx.http().get(at).set(owner.auth).expect(200);
      return (
        await ctx
          .http()
          .patch(at)
          .set(owner.auth)
          .send({ version: body.version, ...fields })
          .expect(status)
      ).body;
    };
    await patch({ onlineBookingEnabled: true, ...LEGAL_TEXTS });
    const { body } = await ctx.http().get(`/v1/public/locations/${salon.slug}`).expect(200);
    expect(body).toMatchObject({ state: 'TX', city: 'Austin', currency: 'USD' });
    await patch({ state: null }, 400);
    expect(await patch({ state: 'CA' })).toMatchObject({ state: 'CA' });
    expect(await patch({ name: 'New name' })).toMatchObject({ state: 'CA' });
    const moved = { country: 'PL', currency: 'PLN', timezone: 'Europe/Warsaw', city: 'Warszawa' };
    expect(await patch({ ...moved, postalCode: '00-001' })).toMatchObject({
      country: 'PL',
      state: null,
    });
  });

  it('keeps no state for a salon elsewhere', async () => {
    const { body } = await ctx
      .http()
      .post(base)
      .set(owner.auth)
      .send({ ...LOCATION, state: 'TX' })
      .expect(201);
    expect(body.state).toBeNull();
  });
});

it('the confirmation has the American address and time', () => {
  const { text } = renderAppointmentEmail('client_confirmation', 'en', {
    salonName: US.name,
    staffName: 'Joe',
    serviceName: 'Haircut',
    address: addressText(US),
    when: formatWhen(AT, NY, 'en'),
    price: formatMoney(4500, 'USD', 'en'),
    customerName: 'Ann',
    customerPhone: '+12125550123',
  } as Parameters<typeof renderAppointmentEmail>[2]);
  expect(text).toContain('123 Main St, Austin, TX 78701');
  expect(text).toContain('3:30 PM');
  expect(text).toContain('$45');
});
