import { expect, it } from 'vitest';
import type { GiftVoucherOrder, GiftVoucherSettings } from '../src/api';
import {
  findOrders,
  orderLine,
  orderWords,
  sellingForm,
  readSellingForm,
} from '../src/voucherOrders';

it('keeps named orders searchable if another order has no client name', () => {
  const unnamed = { number: 4821 } as GiftVoucherOrder;
  const named = { number: 4822, clientName: 'Łucja' } as GiftVoucherOrder;
  expect(findOrders([unnamed, named], 'lucja')).toEqual([named]);
  expect(findOrders([unnamed, named], '4821')).toEqual([unnamed]);
});

it('keeps the order number and gift label without inventing missing date or time', () => {
  const order = { number: 4821, gift: true } as GiftVoucherOrder;
  expect(orderLine(order, '2026-12-28', orderWords.ru)).toBe('№ 4821 · в подарок');
  expect(orderLine({ ...order, date: '2026-12-27' }, '2026-12-28', orderWords.ru)).toBe(
    '№ 4821 · вчера · в подарок',
  );
});

it('leaves missing selling amounts blank and requires correction before saving', () => {
  const form = sellingForm({ enabled: true } as GiftVoucherSettings);
  expect(form).toEqual({ amounts: '', min: '', max: '' });
  expect(readSellingForm(form)).toEqual({ wrong: 'amounts' });
  expect(readSellingForm({ ...form, amounts: '100' })).toEqual({ wrong: 'min' });
});
