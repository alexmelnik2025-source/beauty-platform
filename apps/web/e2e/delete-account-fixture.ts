import type { AccountDeletion } from '@beauty/api-client';

/** The account of the owner's picture (2027-01-01-udalit-akkaunt.png): one American salon. */
const SALON = 'Barber NY';
const nothing = {
  email: 'anna@example.com',
  codeRequired: false,
  revision: 'r1',
  blockers: [],
  bonuses: [],
  coupons: [],
  vouchers: [],
  visits: [],
  orders: [],
  products: [],
  voucherOrders: [],
  waitlist: [],
  banKept: false,
} satisfies AccountDeletion;

const visit = {
  id: '4f0c7f0e-0000-4000-8000-000000000001',
  salonName: SALON,
  serviceName: 'Стрижка',
  customerName: null,
  start: '2027-01-22T19:00:00.000Z',
  timezone: 'America/New_York',
};

export const oneSalon: AccountDeletion = {
  ...nothing,
  bonuses: [{ salonName: SALON, amountGrosze: 1200, currency: 'USD' }],
  vouchers: [
    {
      id: '4f0c7f0e-0000-4000-8000-000000000002',
      salonName: SALON,
      code: 'K7MP4RTX',
      balanceGrosze: 402,
      currency: 'USD',
      validUntil: '2027-12-31',
    },
  ],
  visits: [visit],
};

/** Everything a client can have, in two countries, with long names. */
export const manySalons: AccountDeletion = {
  ...oneSalon,
  codeRequired: true,
  bonuses: [
    ...oneSalon.bonuses,
    {
      salonName: 'Salon Fryzjerski Konstantynopolitańczykowianeczka',
      amountGrosze: 123450,
      currency: 'PLN',
    },
  ],
  coupons: [{ salonName: SALON, name: 'Free beard trim after ten visits' }],
  vouchers: [
    ...oneSalon.vouchers,
    {
      id: '4f0c7f0e-0000-4000-8000-000000000003',
      salonName: 'Salon Fryzjerski Konstantynopolitańczykowianeczka',
      code: 'AB12CD34',
      balanceGrosze: 1234567,
      currency: 'PLN',
      validUntil: '2027-12-31',
    },
  ],
  visits: [
    visit,
    {
      ...visit,
      id: '4f0c7f0e-0000-4000-8000-000000000004',
      salonName: 'Salon Fryzjerski Konstantynopolitańczykowianeczka',
      serviceName: 'Strzyżenie, modelowanie i koloryzacja włosów długich',
      customerName: 'Maria Magdalena Kowalska-Nowakowska',
      start: '2027-02-10T13:30:00.000Z',
      timezone: 'Europe/Warsaw',
    },
  ],
  orders: [{ id: '4f0c7f0e-0000-4000-8000-000000000005', salonName: SALON, number: '1042' }],
  products: [{ salonName: SALON, name: 'Matt clay 100 ml', quantity: 2 }],
  voucherOrders: [{ salonName: SALON, amountGrosze: 5000, currency: 'USD' }],
  waitlist: [{ salonName: SALON, serviceName: 'Haircut', date: '2027-01-15' }],
  banKept: true,
};

export const blocked: AccountDeletion = {
  ...oneSalon,
  blockers: [{ kind: 'order_shipped', salonName: SALON, name: '1042' }],
};

export const refusal = (status: number, code: string) => ({
  status,
  json: { error: { code, message: code } },
});
