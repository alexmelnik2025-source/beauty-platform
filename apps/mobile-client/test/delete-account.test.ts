import { expect, it } from 'vitest';
import { deleteAccountWords as siteWords } from '../../web/lib/i18n/deleteAccount';
import type { AccountDeletion } from '../src/api';
import { LOCALES } from '../src/i18n';
import { deletedText, deletionText } from '../src/screens/deleteAccount';
import { deleteAccountWords } from '../src/screens/deleteAccountWords';

const empty: AccountDeletion = {
  email: 'anna@example.com',
  codeRequired: false,
  revision: 'r',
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
};
const visit = {
  customerName: null,
  id: 'v',
  salonName: 'Nova',
  serviceName: 'Cut',
  start: '2027-01-23T03:00:00.000Z',
  timezone: 'America/New_York',
};
const plain = (text: string | undefined) => text?.replace(/\s/g, ' ');

it('the app and the site say the same, with every placeholder in every language', () => {
  expect(siteWords).toEqual(deleteAccountWords);
  const places = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const locale of LOCALES)
    for (const [key, text] of Object.entries(deleteAccountWords[locale])) {
      expect(text.trim(), `${locale}.${key}`).not.toBe('');
      expect(places(text), `${locale}.${key}`).toEqual(
        places(deleteAccountWords.pl[key as keyof typeof deleteAccountWords.pl]),
      );
    }
});

it('an empty account says only what disappears and what the salon keeps', () => {
  const { money, details, blockers } = deletionText(empty, 'pl');
  expect(money).toEqual([]);
  expect(blockers).toEqual([]);
  expect(details.map((row) => row.key)).toEqual(['gone', 'kept']);
  expect(deletedText([], 'pl')).toEqual([]);
});

it('says that a limit on online booking stays only when there is one, and not where', () => {
  const kept = (banKept: boolean) =>
    deletionText({ ...empty, banKept, visits: [visit] }, 'pl').details.at(-1)?.lines;
  expect(kept(false)).toEqual([deleteAccountWords.pl.keptText]);
  expect(kept(true)).toEqual([deleteAccountWords.pl.keptText, deleteAccountWords.pl.banKept]);
});

it('never adds up two currencies and names the salons when there are several', () => {
  const bonuses = [
    { salonName: 'Nova', amountGrosze: 1000, currency: 'PLN' },
    { salonName: 'Nova 2', amountGrosze: 500, currency: 'PLN' },
    { salonName: 'NY', amountGrosze: 1200, currency: 'USD' },
  ];
  const [row] = deletionText({ ...empty, bonuses }, 'pl').money;
  expect(plain(row?.title)).toMatch(/15(,00)? zł \+ 12(,00)? USD/);
  expect(row?.lines).toHaveLength(4);
  expect(row?.lines[2]).toContain('NY: ');

  const one = deletionText({ ...empty, bonuses: bonuses.slice(0, 1), visits: [visit] }, 'pl');
  expect(one.money[0]?.lines).toEqual([deleteAccountWords.pl.bonusesHint]);
  expect(one.details[1]?.lines[0]).not.toContain('Nova');
});

it('says whose visit it is when the card has another name', () => {
  const [line] = deletionText({ ...empty, visits: [{ ...visit, customerName: 'Maria' }] }, 'pl')
    .details[1]!.lines;
  expect(line).toMatch(/^Cut · 22 stycznia, .* · Maria$/);
});

it("uses the salon's own day for a visit", () => {
  expect(deletedText([visit], 'pl')[0]).toContain('22 stycznia');
  const two = deletedText([visit, { ...visit, salonName: 'B' }], 'pl');
  expect(two[0]?.match(/22 stycznia/g)).toHaveLength(1);
  expect(two[1]).toBe(deleteAccountWords.pl.salonsTold);
});
