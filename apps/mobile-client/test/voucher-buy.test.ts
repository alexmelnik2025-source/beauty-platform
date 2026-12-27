import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClientApi, type ClientVoucher, type ClientVoucherOrder } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { voucherFromPush } from '../src/push';
import { buyWords } from '../src/screens/voucher/buyWords';
import { VoucherOrderScreen } from '../src/screens/voucher/VoucherOrderScreen';
import { VouchersView } from '../src/screens/VouchersView';
import { shareSalon } from '../src/share';
import { typedAmount, voucherShare } from '../src/voucherBuy';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const plain = (html: string) => html.replace(/\s/g, ' ');

const offer = {
  presetsGrosze: [2_000, 10_000, 20_000],
  minGrosze: 5_000,
  maxGrosze: 200_000,
  validMonths: 12,
};
const voucher: ClientVoucher = {
  id: 'v',
  salonName: 'Studio',
  code: 'JQXVKCDZ',
  amountGrosze: 20_000,
  balanceGrosze: 20_000,
  currency: 'PLN',
  validUntil: '2027-12-27',
  status: 'active',
  soldDate: '2026-12-27',
  orderId: 'o1',
  gift: { to: 'Kasia', message: 'С днём рождения!', from: 'Adam' },
  canGive: true,
  uses: [],
};
const order: ClientVoucherOrder = {
  id: 'o1',
  salonName: 'Studio',
  number: 4821,
  amountGrosze: 20_000,
  currency: 'PLN',
  gift: voucher.gift,
  status: 'waiting',
  createdDate: '2026-12-27',
  expiresDate: '2027-01-10',
};
const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
const wallet = (items: ClientVoucher[], orders: ClientVoucherOrder[] = []) =>
  plain(
    renderToStaticMarkup(
      createElement(VouchersView, {
        api,
        t: DICTIONARIES.ru,
        locale: 'ru',
        items,
        orders,
        onOrder: vi.fn(),
        onBuy: vi.fn(),
        onAdded: vi.fn(),
        onSessionEnded: vi.fn(),
      }),
    ),
  );
const w = buyWords.ru;

describe('the typed amount', () => {
  it('is a whole amount within the limits, or one of the buttons', () => {
    expect(typedAmount('50', offer)).toBe(5_000);
    expect(typedAmount(' 2 000 ', offer)).toBe(200_000);
    expect(typedAmount('20', offer)).toBe(2_000);
    for (const wrong of ['', '49', '2001', '100,50', '100.5', '-100', '1e3', 'sto', '99999999'])
      expect(typedAmount(wrong, offer), wrong).toBeNull();
  });
});

describe('the wallet', () => {
  it('distinguishes orders for the same amount at one salon by their spoken numbers', () => {
    const html = wallet([], [order, { ...order, id: 'o2', number: 1234 }]);
    for (const digits of ['4 8 2 1', '1 2 3 4'])
      expect(html).toMatch(
        new RegExp('aria-label="[^"]*Studio[^"]*' + w.number + ' ' + digits + '"'),
      );
  });

  it('shows a waiting order without any code, and the way to buy', () => {
    const html = wallet([], [order]);
    for (const text of ['Studio', '200 zł', w.waiting, w.waitingHint, w.buy])
      expect(html).toContain(text);
    expect(html).not.toContain(DICTIONARIES.ru.voucherCheck.code);
    // Not "you have no vouchers" next to an order.
    expect(html).not.toContain('У вас пока нет сертификатов');
  });

  it('offers to send only a gift that can still be given', () => {
    const mine = wallet([voucher]);
    expect(mine).toContain(w.send);
    expect(mine).toContain('Для Kasia · С днём рождения!');
    const received = wallet([{ ...voucher, orderId: null, canGive: false }]);
    expect(received).not.toContain(w.send);
    expect(received).toContain('от Adam · С днём рождения!');
    expect(received).not.toContain('Kasia');
  });

  it('works with a server that does not know orders yet', () => {
    const old = { ...voucher } as Partial<ClientVoucher>;
    delete old.gift;
    delete old.canGive;
    const html = plain(
      renderToStaticMarkup(
        createElement(VouchersView, {
          api,
          t: DICTIONARIES.pl,
          locale: 'pl',
          items: [old as ClientVoucher],
          onOrder: vi.fn(),
          onBuy: vi.fn(),
          onAdded: vi.fn(),
          onSessionEnded: vi.fn(),
        }),
      ),
    );
    expect(html).toContain('200 zł');
    expect(html).not.toContain(buyWords.pl.send);
  });
});

it('the screen for the till has the number and until when it is kept', () => {
  const html = plain(
    renderToStaticMarkup(
      createElement(VoucherOrderScreen, {
        api,
        t: DICTIONARIES.ru,
        locale: 'ru',
        order,
        onBack: vi.fn(),
        onSessionEnded: vi.fn(),
      }),
    ),
  );
  for (const text of [w.waiting, w.showScreen, '4821', '200 zł', '10.01.2027', w.cancel])
    expect(html).toContain(text);
  expect(html).toContain('aria-label="4 8 2 1"');
});

describe('sending the gift', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says everything the person needs, and has no link', async () => {
    const share = voucherShare(voucher, 'ru');
    expect(plain(share.message)).toBe(
      'Подарочный сертификат 200 zł · Studio Для Kasia С днём рождения! от Adam ' +
        'Код: JQXV KCDZ, действует до 27.12.2027. Добавьте сертификат по коду в приложении, в Кошельке.',
    );
    const webShare = vi.fn(async () => undefined);
    await expect(shareSalon(share, { webShare })).resolves.toBe('shared');
    // An empty address would be read as the page the app is open at.
    expect(webShare).toHaveBeenCalledWith({ title: w.gift, text: share.message });
  });

  it('leaves out what was not filled in', () => {
    const share = voucherShare(
      { ...voucher, gift: { to: 'Kasia', message: null, from: null } },
      'pl',
    );
    expect(share.message.split('\n')).toHaveLength(3);
  });
});

it('a paid voucher’s push opens the vouchers', () => {
  expect(voucherFromPush({ type: 'voucher_paid', organizationId: 'o' })).toBe(true);
  for (const other of [null, 'voucher_paid', {}, { type: 'birthday_gift' }])
    expect(voucherFromPush(other)).toBe(false);
});

it('repeats an order with the same key and body', async () => {
  const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(order));
  const client = new ClientApi('', { get: async () => 'token', set: async () => {} }, fetchFn);
  const input = { slug: 'studio', amountGrosze: 20_000, gift: null };
  await client.restore();
  fetchFn.mockClear();
  await client.orderVoucher(input, 'key-0001').catch(() => undefined);
  await client.orderVoucher(input, 'key-0001').catch(() => undefined);
  const sent = fetchFn.mock.calls.map(([url, init]) => [
    url,
    new Headers(init?.headers).get('idempotency-key'),
    init?.body,
  ]);
  expect(sent).toEqual([sent[0], sent[0]]);
  expect(sent[0]).toEqual(['/v1/client/gift-voucher-orders', 'key-0001', JSON.stringify(input)]);
});

it('has the same words and blanks in all six languages', () => {
  const blanks = (value: string) => (value.match(/\{\w+\}/g) ?? []).sort();
  const pl = buyWords.pl;
  for (const locale of LOCALES)
    for (const [key, value] of Object.entries(buyWords[locale])) {
      expect(value, `${locale}.${key}`).not.toBe('');
      expect(blanks(value), `${locale}.${key}`).toEqual(blanks(pl[key as keyof typeof pl]));
    }
});
