import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  BusinessApi,
  type GiftVoucherOrder,
  type MemberList,
  type PermissionCatalog,
} from '../src/api';
import { businessMenuAccess } from '../src/businessMenu';
import { LOCALES } from '../src/i18n';
import { pl } from '../src/locales/pl';
import { noticeDestination, type Notice } from '../src/notifications';
import { draftRights, isCustom, memberUnchanged } from '../src/rights';
import {
  findOrders,
  orderLine,
  orderPayError,
  orderWords,
  readSellingForm,
  sellingForm,
  voucherMoney,
} from '../src/voucherOrders';

const nbsp = (s: string) => s.replace(/\s/g, ' ');
const order = (over: Partial<GiftVoucherOrder> = {}): GiftVoucherOrder => ({
  id: 'o1',
  number: 4821,
  clientName: 'Łucja Żak',
  amountGrosze: 20_000,
  gift: false,
  date: '2026-12-27',
  time: '12:40',
  status: 'waiting',
  ...over,
});

describe('vouchers that wait for payment', () => {
  it('are found by the number or a part of the name, without Polish letters too', () => {
    const list = [order(), order({ id: 'o2', number: 4796, clientName: 'Kasia Demo 9' })];
    const found = (text: string) => findOrders(list, text).map((x) => x.id);
    expect(found('')).toEqual(['o1', 'o2']);
    expect(found('4821')).toEqual(['o1']);
    expect(found('№ 4796')).toEqual(['o2']);
    expect(found('48')).toEqual(['o1']);
    expect(found('lucja')).toEqual(['o1']);
    expect(found('KASIA')).toEqual(['o2']);
    // A voucher code is nobody's order.
    expect(found('JQXV-KCDZ')).toEqual([]);
  });

  it('say the number, when and for whom, not who receives the gift', () => {
    const w = orderWords.ru;
    expect(orderLine(order(), '2026-12-27', w)).toBe('№ 4821 · сегодня, 12:40 · себе');
    expect(orderLine(order({ gift: true }), '2026-12-28', w)).toBe(
      '№ 4821 · вчера, 12:40 · в подарок',
    );
    // Over the new year.
    expect(orderLine(order({ date: '2026-12-31' }), '2027-01-01', w)).toContain('вчера');
    expect(orderLine(order(), '2027-01-03', w)).toContain('27.12.2026');
  });

  it('show whole amounts without grosze', () => {
    expect(nbsp(voucherMoney(20_000, 'PLN', 'ru'))).toBe('200 zł');
    expect(nbsp(voucherMoney(120_000, 'PLN', 'pl'))).toBe('1200 zł');
    expect(nbsp(voucherMoney(4_950, 'PLN', 'pl'))).toBe('49,50 zł');
    expect(nbsp(voucherMoney(100_000, 'EUR', 'en'))).toBe('€1,000');
  });

  it('close on a refusal that is final and stay open after a lost answer', () => {
    const w = orderWords.pl;
    const say = (status: number, code: string) =>
      orderPayError(new ApiError(status, 'x', code), pl, w);
    expect(say(409, 'VOUCHER_ORDER_PAID')).toEqual({ text: w.alreadyPaid, closed: true });
    expect(say(409, 'VOUCHER_ORDER_CANCELLED')).toEqual({ text: w.wasCancelled, closed: true });
    expect(say(409, 'VOUCHER_ORDER_EXPIRED')).toEqual({ text: w.wasExpired, closed: true });
    expect(say(504, 'TIMEOUT')).toEqual({ text: w.notConfirmed, closed: false });
    expect(orderPayError(new Error('network'), pl, w)).toEqual({
      text: w.notConfirmed,
      closed: false,
    });
    expect(say(403, 'FORBIDDEN').closed).toBe(false);
  });

  it('are paid with the key of that payment', async () => {
    const fetchFn = vi.fn(async (url: string, _init?: RequestInit) =>
      Response.json(
        url.endsWith('/auth/refresh') ? { accessToken: 'a', refreshToken: 'r' } : order(),
      ),
    );
    const api = new BusinessApi('', { get: async () => 'r', set: async () => {} }, fetchFn);
    await api.restore().catch(() => undefined);
    await api.payVoucherOrder('org', 'loc', 'o1', 'blik', 'order-key-1');
    const [url, init] = fetchFn.mock.calls.at(-1)!;
    expect(url).toBe('/v1/organizations/org/locations/loc/gift-voucher-orders/o1/pay');
    expect(new Headers(init?.headers).get('idempotency-key')).toBe('order-key-1');
    expect(init?.body).toBe('{"paymentMethod":"blik"}');
  });
});

describe('the owner’s amounts', () => {
  const saved = {
    enabled: true,
    presetsGrosze: [10_000, 20_000, 30_000, 40_000],
    minGrosze: 5_000,
    maxGrosze: 200_000,
  };
  const form = sellingForm(saved);
  it('are shown and read back the same', () => {
    expect(form).toEqual({ amounts: '100, 200, 300, 400', min: '50', max: '2000' });
    expect({ enabled: true, ...readSellingForm(form) }).toEqual(saved);
  });
  it('say which field is wrong', () => {
    for (const amounts of ['', '100, 100', '1,2,3,4,5', '100, x', '0'])
      expect(readSellingForm({ ...form, amounts }), amounts).toEqual({ wrong: 'amounts' });
    expect(readSellingForm({ ...form, min: '49,50' })).toEqual({ wrong: 'min' });
    expect(readSellingForm({ ...form, max: '20' })).toEqual({ wrong: 'max' });
  });
});

describe('the right to sell vouchers', () => {
  const catalog = {
    permissions: [{ key: 'createOwnAppointments', default: true }],
    sections: ['manageShop'],
  } as unknown as PermissionCatalog;
  const member = (over: Partial<MemberList[number]> = {}) =>
    ({
      membershipId: 'm',
      role: 'staff',
      access: 'specialist',
      staffCategoryId: null,
      overrides: {},
      ...over,
    }) as MemberList[number];

  it('is a choice next to the level, not another level', () => {
    const kasia = member();
    const given = draftRights(kasia, catalog, { exceptions: { sellVouchers: 'yes' } });
    expect(given.overrides).toEqual({ sellVouchers: true });
    expect(isCustom(given, catalog)).toBe(false);
    expect(memberUnchanged(kasia, null, given.overrides)).toBe(false);
  });

  it('stays when the level changes, and is taken back only by an explicit "no"', () => {
    const kasia = member({ overrides: { sellVouchers: true, manageShop: true } });
    expect(draftRights(kasia, catalog, { level: 'reception' }).overrides).toEqual({
      sellVouchers: true,
    });
    expect(draftRights(kasia, catalog, { exceptions: { sellVouchers: 'no' } }).overrides).toEqual({
      sellVouchers: false,
      manageShop: true,
    });
  });

  it('is off for a specialist and always on for owners and managers', () => {
    expect(businessMenuAccess('staff').sellVouchers).toBe(false);
    expect(businessMenuAccess('staff', { sellVouchers: true }).sellVouchers).toBe(true);
    for (const role of ['owner', 'manager'] as const)
      expect(businessMenuAccess(role).sellVouchers).toBe(true);
  });
});

it('the notification opens the vouchers', () => {
  const notice = { type: 'voucher.order_new', appointmentId: null, data: {} } as unknown as Notice;
  expect(noticeDestination(notice, false)).toEqual({ screen: 'vouchers' });
});

it('has the same words and blanks in all four languages', () => {
  const blanks = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
  for (const locale of LOCALES)
    for (const [key, value] of Object.entries(orderWords[locale])) {
      expect(value, `${locale}.${key}`).not.toBe('');
      expect(blanks(value), `${locale}.${key}`).toEqual(
        blanks(orderWords.pl[key as keyof typeof orderWords.pl]),
      );
    }
});
