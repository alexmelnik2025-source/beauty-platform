import { describe, expect, it } from 'vitest';
import { fill, LOCALES, pickLocale } from '../src/i18n';
import { pluralForm } from '../src/plural';
import { counterSaleWords, productCount } from '../src/screens/counterSaleWords';
import { saleProductsWords } from '../src/screens/saleProductsWords';
import { usedProductsWords } from '../src/screens/usedProductsWords';

const receipts = [
  {
    count: 0,
    pl: 'produktów',
    en: 'products',
    uk: 'товарів',
    ru: 'товаров',
    lt: 'prekių',
    de: 'Produkte',
    fr: 'produit',
    es: 'productos',
    it: 'prodotti',
    pt: 'produtos',
  },
  {
    count: 1,
    pl: 'produkt',
    en: 'product',
    uk: 'товар',
    ru: 'товар',
    lt: 'prekė',
    de: 'Produkt',
    fr: 'produit',
    es: 'producto',
    it: 'prodotto',
    pt: 'produto',
  },
  {
    count: 2,
    pl: 'produkty',
    en: 'products',
    uk: 'товари',
    ru: 'товара',
    lt: 'prekės',
    de: 'Produkte',
    fr: 'produits',
    es: 'productos',
    it: 'prodotti',
    pt: 'produtos',
  },
  {
    count: 5,
    pl: 'produktów',
    en: 'products',
    uk: 'товарів',
    ru: 'товаров',
    lt: 'prekės',
    de: 'Produkte',
    fr: 'produits',
    es: 'productos',
    it: 'prodotti',
    pt: 'produtos',
  },
  {
    count: 11,
    pl: 'produktów',
    en: 'products',
    uk: 'товарів',
    ru: 'товаров',
    lt: 'prekių',
    de: 'Produkte',
    fr: 'produits',
    es: 'productos',
    it: 'prodotti',
    pt: 'produtos',
  },
  {
    count: 12,
    pl: 'produktów',
    en: 'products',
    uk: 'товарів',
    ru: 'товаров',
    lt: 'prekių',
    de: 'Produkte',
    fr: 'produits',
    es: 'productos',
    it: 'prodotti',
    pt: 'produtos',
  },
  {
    count: 13,
    pl: 'produktów',
    en: 'products',
    uk: 'товарів',
    ru: 'товаров',
    lt: 'prekių',
    de: 'Produkte',
    fr: 'produits',
    es: 'productos',
    it: 'prodotti',
    pt: 'produtos',
  },
  {
    count: 14,
    pl: 'produktów',
    en: 'products',
    uk: 'товарів',
    ru: 'товаров',
    lt: 'prekių',
    de: 'Produkte',
    fr: 'produits',
    es: 'productos',
    it: 'prodotti',
    pt: 'produtos',
  },
  {
    count: 21,
    pl: 'produktów',
    en: 'products',
    uk: 'товар',
    ru: 'товар',
    lt: 'prekė',
    de: 'Produkte',
    fr: 'produits',
    es: 'productos',
    it: 'prodotti',
    pt: 'produtos',
  },
  {
    count: 22,
    pl: 'produkty',
    en: 'products',
    uk: 'товари',
    ru: 'товара',
    lt: 'prekės',
    de: 'Produkte',
    fr: 'produits',
    es: 'productos',
    it: 'prodotti',
    pt: 'produtos',
  },
];
const expected = {
  pl: {
    next: 'Dalej · {n} szt. · 10 zł',
    added: 'dodano: {n}',
    done: 'Gotowe · {n}',
  },
  en: {
    next: 'Next · {n} pcs · 10 zł',
    added: 'added: {n}',
    done: 'Done · {n}',
  },
  uk: {
    next: 'Далі · {n} шт. · 10 zł',
    added: 'додано: {n}',
    done: 'Готово · {n}',
  },
  ru: {
    next: 'Дальше · {n} шт. · 10 zł',
    added: 'добавлено: {n}',
    done: 'Готово · {n}',
  },
  lt: { next: 'Toliau · {n} vnt. · 10 zł', added: 'pridėta: {n}', done: 'Atlikta · {n}' },
  de: { next: 'Weiter · {n} Stk. · 10 zł', added: 'hinzugefügt: {n}', done: 'Fertig · {n}' },
  fr: { next: 'Suivant · {n} u. · 10 zł', added: 'ajouté : {n}', done: 'Terminé · {n}' },
  es: { next: 'Siguiente · {n} uds. · 10 zł', added: 'añadido: {n}', done: 'Listo · {n}' },
  it: { next: 'Avanti · {n} pz · 10 zł', added: 'aggiunti: {n}', done: 'Fatto · {n}' },
  pt: { next: 'Seguinte · {n} un. · 10 zł', added: 'adicionado: {n}', done: 'Concluído · {n}' },
};

describe.each(LOCALES)('sale and visit products (%s)', (locale) => {
  it('keeps every label and its placeholders in each translation', () => {
    for (const words of [counterSaleWords, productCount, saleProductsWords, usedProductsWords]) {
      const translated: Record<string, string> = words[locale];
      expect(Object.keys(translated).sort()).toEqual(Object.keys(words.pl).sort());
      for (const [key, source] of Object.entries(words.pl)) {
        expect(translated[key]?.trim(), key).toBeTruthy();
        expect(translated[key]?.match(/\{\w+\}/g)?.sort(), key).toEqual(
          source.match(/\{\w+\}/g)?.sort(),
        );
      }
    }
  });
});

describe.each(Object.keys(expected) as (keyof typeof expected)[])(
  'sale and visit counts (%s)',
  (locale) => {
    const labels = expected[locale];

    it.each(receipts)(
      'shows the product count in the sale receipt for $count',
      ({ count, ...nouns }) => {
        const template = productCount[locale][pluralForm(locale, count)];
        expect(fill(template, { n: String(count) })).toBe(`${count} ${nouns[locale]}`);
      },
    );

    it.each([...receipts.map(({ count }) => String(count)), '—'])(
      'preserves quantity %s in sale and visit actions',
      (n) => {
        expect(fill(counterSaleWords[locale].next, { n, amount: '10 zł' })).toBe(
          labels.next.replace('{n}', n),
        );
        expect(fill(saleProductsWords[locale].added, { n })).toBe(labels.added.replace('{n}', n));
        expect(fill(usedProductsWords[locale].done, { n })).toBe(labels.done.replace('{n}', n));
      },
    );
  },
);

it('uses Polish sale and visit labels for an unknown saved language', () => {
  const locale = pickLocale('xx');
  expect(counterSaleWords[locale].title).toBe('Sprzedaż');
  expect(saleProductsWords[locale].add).toBe('+ Produkt');
  expect(usedProductsWords[locale].title).toBe('Użyte produkty');
  expect(fill(productCount[locale][pluralForm(locale, 22)], { n: '22' })).toBe('22 produkty');
});
