import { describe, expect, it } from 'vitest';
import {
  missingPieces,
  orderedProducts,
  orderRequest,
  orderSuppliers,
  planOrder,
  startEdit,
  whyOrder,
  withTerms,
  type OrderBook,
  type OrderProduct,
} from '../../shared/orderDraft';
import { orderWords } from '../../shared/orderWords';
import { LOCALES } from '../src/i18n';
import { orderText } from '../src/stock';

const paste: OrderProduct = {
  id: 'paste',
  name: 'Pasta',
  supplier: 'Lab',
  active: true,
  stockQuantity: 33,
  effectiveLowStockAt: 5,
  purchasePriceGrosze: 1800,
};
const empty: OrderBook = { orders: [], packs: [], terms: [] };
const stock = {
  sold30: new Map([['paste', 30]]),
  work30: new Map([['paste', 8]]),
  held: new Map([['paste', 6]]),
};
const sent = (quantity: number, received = 0) => ({
  id: 'o1',
  supplier: 'Lab',
  status: 'sent' as const,
  version: 2,
  leadDays: 7,
  reserveWeeks: 4,
  sentAt: '2027-01-05T10:00:00.000Z',
  items: [{ productId: 'paste', name: 'Pasta', quantity, received }],
});
const plan = (products = [paste], book = empty, edit = startEdit(book, 'lab'), s = stock) =>
  planOrder(products, s, book, 'lab', edit);

describe('the suggestion', () => {
  it('9 a week for 5 weeks, 27 free, a box of 12 → 24, and it says why', () => {
    const book = { ...empty, packs: [{ productId: 'paste', packSize: 12 }] };
    const now = plan([paste], book);
    expect(now.lines[0]).toMatchObject({ need: 45, free: 27, rest: 18, suggested: 24 });
    expect(now.totalGrosze).toBe(43200);
    expect(whyOrder(now.lines[0]!, now, orderWords.pl)).toBe(
      '45 szt. na 5 tyg. (dostawa 7 dni i zapas 4 tyg.) − 27 wolnych = 18. Karton ma 12 szt.',
    );
  });

  it('what is on the way is taken off; only the missing pieces count', () => {
    const on = (quantity: number, received: number) =>
      plan([paste], { ...empty, orders: [sent(quantity, received)] }).lines[0];
    expect(on(12, 0)).toMatchObject({ onWay: 12, suggested: 6 });
    expect(on(12, 10)).toMatchObject({ onWay: 2, suggested: 16 });
    expect(on(18, 0)).toMatchObject({ suggested: 0, listed: true });
    expect([...missingPieces(sent(12, 10))]).toEqual([['paste', 2]]);
    expect([...missingPieces(sent(12, 12))]).toEqual([]);
  });

  it('keeps the least the salon wants to have, and never guesses uncounted products', () => {
    const quiet = { sold30: new Map(), work30: new Map(), held: new Map() };
    const few = plan([{ ...paste, stockQuantity: 2 }], empty, undefined, quiet);
    expect(few.lines[0]).toMatchObject({ suggested: 4, atLeast: 5 });
    expect(whyOrder(few.lines[0]!, few, orderWords.pl)).toBe(
      '6 szt., żeby było więcej niż 5 − 2 wolnych = 4.',
    );
    const lines = plan([
      { ...paste, stockQuantity: null },
      { ...paste, id: 'x', active: false },
    ]).lines;
    expect(lines).toMatchObject([{ suggested: 0, listed: false }]);
  });

  it('numbers a person chose stay; the others follow new terms', () => {
    const start = startEdit(empty, 'lab');
    const longer = withTerms(start, plan(), { reserve: '8' });
    expect(plan([paste], empty, longer).lines[0]!.suggested).toBe(53);
    const own = { ...start, pieces: { paste: '20' } };
    const kept = withTerms(own, plan([paste], empty, own), { reserve: '8' });
    expect(plan([paste], empty, kept).lines[0]!.quantity).toBe(20);
    const box = withTerms(start, plan(), {}, { productId: 'paste', text: '12' });
    expect(plan([paste], empty, box).lines[0]!.quantity).toBe(24);
    for (const wrong of [
      { ...start, lead: '' },
      { ...start, reserve: '53' },
      { ...start, pieces: { paste: '1.5' } },
      { ...start, packs: { paste: '0' } },
    ])
      expect(plan([paste], empty, wrong).wrong).toBe(true);
  });

  it('saves the draft, opens it again and makes one text for the suppliers', () => {
    const edit = { ...startEdit(empty, 'lab'), pieces: { paste: '0' }, packs: { paste: '' } };
    expect(orderRequest(plan([paste], empty, edit), edit, 'Lab')).toEqual({
      version: null,
      supplier: 'Lab',
      leadDays: 7,
      reserveWeeks: 4,
      items: [{ productId: 'paste', quantity: 0 }],
      packs: [{ productId: 'paste', packSize: null }],
    });
    const draft = { ...sent(20), status: 'draft' as const, version: 3, leadDays: 10 };
    const book = { ...empty, orders: [draft] };
    expect(startEdit(book, 'lab')).toMatchObject({
      version: 3,
      lead: '10',
      pieces: { paste: '20' },
    });
    const oil = { ...paste, id: 'oil', name: 'Olejek', supplier: null, stockQuantity: 0 };
    const suppliers = orderSuppliers([oil, paste], stock, book);
    expect(suppliers.map((x) => [x.key, x.count])).toEqual([
      ['lab', 1],
      ['', 1],
    ]);
    const ordered = orderedProducts(suppliers.map((x) => x.plan));
    const labels = { title: 'Zamówienie', noSupplier: 'bez dostawcy', pieces: '{n} szt.' };
    expect(orderText(ordered.products, new Map(), labels, ordered.pieces)).toBe(
      'Zamówienie — Lab:\n- Pasta — 20 szt.\n\nZamówienie — bez dostawcy:\n- Olejek — 6 szt.',
    );
  });
});

it('every language has all the words', () => {
  // The cabinet has two languages more.
  expect(Object.keys(orderWords).sort()).toEqual([...LOCALES, 'sq', 'tr'].sort());
});
