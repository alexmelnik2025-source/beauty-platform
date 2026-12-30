import { expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { foundProducts, importWords } from '../src/screens/importWords';
import { simpleShopWords } from '../src/screens/simpleShopWords';

it.each([
  ['pl', 'Import produktów', 'Szukaj lub wpisz kod kreskowy', 'Brak nazwy'],
  ['en', 'Product import', 'Search or enter a barcode', 'Missing name'],
  ['uk', 'Завантаження товарів', 'Пошук або штрихкод', 'Немає назви'],
  ['ru', 'Загрузка товаров', 'Поиск или штрихкод', 'Нет названия'],
] as const)('checks import and shop labels in %s', (locale, entry, search, noName) => {
  const words = importWords[locale];
  const shop = simpleShopWords[locale];
  expect(words.entry).toBe(entry);
  expect(words.NO_NAME).toBe(noName);
  expect(shop.search).toBe(search);
  expect(Object.keys(shop).sort()).toEqual(Object.keys(simpleShopWords.pl).sort());
  expect(
    Object.keys(words)
      .filter((key) => key !== 'foundOne')
      .sort(),
  ).toEqual(Object.keys(importWords.pl).sort());
  for (const label of [...Object.values(words), ...Object.values(shop)])
    expect(label).toMatch(/\S/);
  expect(words.count.match(/\{\w+\}/g)).toEqual(['{n}', '{total}']);
  expect(words.submit.match(/\{\w+\}/g)).toEqual(['{n}']);
  expect(Object.hasOwn(words, 'UNKNOWN_REASON')).toBe(false);
});

it.each([
  [0, 'produktów', 'products', 'товарів', 'Найдено 0 товаров'],
  [1, 'produkt', 'product', 'товар', 'Найден 1 товар'],
  [2, 'produkty', 'products', 'товари', 'Найдено 2 товара'],
  [5, 'produktów', 'products', 'товарів', 'Найдено 5 товаров'],
  [11, 'produktów', 'products', 'товарів', 'Найдено 11 товаров'],
  [12, 'produktów', 'products', 'товарів', 'Найдено 12 товаров'],
  [13, 'produktów', 'products', 'товарів', 'Найдено 13 товаров'],
  [14, 'produktów', 'products', 'товарів', 'Найдено 14 товаров'],
  [21, 'produktów', 'products', 'товар', 'Найден 21 товар'],
  [22, 'produkty', 'products', 'товари', 'Найдено 22 товара'],
] as const)('formats %i products in all salon languages', (n, pl, en, uk, ru) => {
  const expected = {
    pl: `Znaleziono ${n} ${pl}`,
    en: `${n} ${en} found`,
    uk: `Знайдено ${n} ${uk}`,
    ru,
  } satisfies Record<Locale, string>;
  for (const locale of Object.keys(expected) as Locale[]) {
    const message = foundProducts(locale, n);
    expect(message.split('.')[0]).toBe(expected[locale]);
    expect(message).not.toMatch(/[{}]|undefined/);
  }
});

it.each(['xx', 'constructor'])('uses the salon default for unknown locale %s', (code) => {
  expect(foundProducts(code as Locale, 22)).toBe(foundProducts('pl', 22));
});
