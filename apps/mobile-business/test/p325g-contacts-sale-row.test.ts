import React, { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import type { ContactsForm } from '../src/clientContacts';
import { DICTIONARIES, fill } from '../src/i18n';
import { ClientContactsFields } from '../src/screens/ClientContactsFields';
import { SaleProductRow } from '../src/screens/SaleProductRow';
import { saleProductsWords } from '../src/screens/saleProductsWords';
import type { VisitSaleProduct } from '../src/stock';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/HistoryScreen', () => ({ withNetworkTimeout: vi.fn() }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => {
  vi.stubGlobal('React', React);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function textById(html: string, id: string) {
  return html.split(`id="${id}"`)[1]?.match(/^[^>]*>([^<]*)</)?.[1];
}

const form = {
  name: 'Я'.repeat(100),
  phone: '+48600100200',
  email: 'a'.repeat(64) + '@' + 'b'.repeat(60) + '.example',
  locale: 'uk' as const,
};
const languages = ['pl', 'en', 'uk', 'ru'] as const;
it.each(languages)('links errors only to the affected contacts (%s)', (language) => {
  const t = DICTIONARIES[language];
  const k = t.clientCard;
  for (const [problem, duplicate, errors] of [
    ['name', 'phone', [k.badName, k.phoneExists, null]],
    ['phone', 'email', [null, k.badPhone, k.emailExists]],
    ['email', undefined, [null, null, k.badEmail]],
    [null, undefined, [null, null, null]],
  ] as const) {
    const html = renderToStaticMarkup(
      createElement(ClientContactsFields, {
        t,
        form,
        onChange: vi.fn(),
        problem,
        duplicate: duplicate ? { field: duplicate } : undefined,
        timeZone: 'Europe/Warsaw',
      }),
    );
    const inputs = html.match(/<input[^>]*>/g);
    expect(inputs).toHaveLength(3);
    expect(html.match(/role="alert"/g) ?? []).toHaveLength(errors.filter(Boolean).length);
    (['name', 'phone', 'email'] as const).forEach((key, i) => {
      const input = inputs![i]!;
      expect(input).toContain(`aria-label="${k[key]}"`);
      expect(input).toContain(`value="${form[key]}"`);
      const id = input.match(/aria-describedby="([^"]+)"/)?.[1];
      if (errors[i]) {
        expect(input).toContain('aria-invalid="true"');
        expect(id).toBeTruthy();
        expect(textById(html, id!)).toBe(`! ${errors[i]}`);
      } else expect(id).toBeUndefined();
    });
  }
});

it.each(languages)(
  'includes price, reservation and added quantity in the web button description (%s)',
  (language) => {
    const t = DICTIONARIES[language];
    const words = saleProductsWords[language];
    const name = 'Shampoo'.repeat(20);
    const price = '1\u00a0234\u00a0567,89\u00a0PLN';
    const html = renderToStaticMarkup(
      createElement(SaleProductRow, {
        t,
        words,
        api: {} as BusinessApi,
        salon: {
          orgId: 'o',
          orgName: 'Org',
          locationId: 'l',
          locationName: 'Salon',
          city: 'Warsaw',
          currency: 'PLN',
          role: 'owner',
        },
        product: { id: 'p', name, stockQuantity: 2, reserved: 2 } as VisitSaleProduct,
        price,
        added: 2,
        busy: false,
        onSell: vi.fn(),
      }),
    );

    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain(`aria-label="${fill(t.products.addSaleFor, { name })}"`);
    const ids = html.match(/aria-describedby="([^"]+)"/)?.[1]?.split(' ');
    expect(ids).toHaveLength(3);
    [price, words.held, fill(words.added, { n: '2' })].forEach((value, i) => {
      const text = textById(html, ids![i]!);
      expect(text).toContain(value);
    });
  },
);

it('keeps an unknown language code readable even when it matches an inherited key', () => {
  const html = renderToStaticMarkup(
    createElement(ClientContactsFields, {
      t: DICTIONARIES.en,
      form: { ...form, locale: 'constructor' } as unknown as ContactsForm,
      onChange: vi.fn(),
      problem: null,
      timeZone: 'Europe/Warsaw',
    }),
  );
  expect(html).toContain('aria-label="CONSTRUCTOR"');
  expect(html).toContain('>CONSTRUCTOR<');
});
