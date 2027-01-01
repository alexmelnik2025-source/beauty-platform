import { expect, it } from 'vitest';
import type { Locale } from '../src/api';
import { foundProducts, importWords } from '../src/screens/importWords';
import { simpleShopWords } from '../src/screens/simpleShopWords';

it.each([
  ['pl', 'Import produktów', 'Szukaj lub wpisz kod kreskowy', 'Brak nazwy'],
  ['en', 'Product import', 'Search or enter a barcode', 'Missing name'],
  ['uk', 'Завантаження товарів', 'Пошук або штрихкод', 'Немає назви'],
  ['ru', 'Загрузка товаров', 'Поиск или штрихкод', 'Нет названия'],
  ['lt', 'Prekių importas', 'Ieškokite arba įveskite brūkšninį kodą', 'Nėra pavadinimo'],
  ['de', 'Produktimport', 'Suchen oder Barcode eingeben', 'Name fehlt'],
  ['fr', 'Import de produits', 'Rechercher ou saisir un code-barres', 'Nom manquant'],
  ['es', 'Importación de productos', 'Busque o introduzca el código de barras', 'Falta el nombre'],
  ['it', 'Importazione prodotti', 'Cerchi o inserisca il codice a barre', 'Manca il nome'],
  ['pt', 'Importação de produtos', 'Pesquise ou introduza o código de barras', 'Falta o nome'],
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
  [0, 'produktów', 'products', 'товарів', 'Найдено 0 товаров', 'prekių'],
  [1, 'produkt', 'product', 'товар', 'Найден 1 товар', 'prekė'],
  [2, 'produkty', 'products', 'товари', 'Найдено 2 товара', 'prekės'],
  [5, 'produktów', 'products', 'товарів', 'Найдено 5 товаров', 'prekės'],
  [11, 'produktów', 'products', 'товарів', 'Найдено 11 товаров', 'prekių'],
  [12, 'produktów', 'products', 'товарів', 'Найдено 12 товаров', 'prekių'],
  [13, 'produktów', 'products', 'товарів', 'Найдено 13 товаров', 'prekių'],
  [14, 'produktów', 'products', 'товарів', 'Найдено 14 товаров', 'prekių'],
  [21, 'produktów', 'products', 'товар', 'Найден 21 товар', 'prekė'],
  [22, 'produkty', 'products', 'товари', 'Найдено 22 товара', 'prekės'],
] as const)('formats %i products in all salon languages', (n, pl, en, uk, ru, lt) => {
  const expected = {
    pl: `Znaleziono ${n} ${pl}`,
    en: `${n} ${en} found`,
    uk: `Знайдено ${n} ${uk}`,
    ru,
    lt: `Rasta: ${n} ${lt}`,
    de: `${n} ${n === 1 ? 'Produkt' : 'Produkte'} gefunden`,
    fr: `${n} ${n < 2 ? 'produit' : 'produits'}\u00a0: voici le résultat`,
    es: `Resultado: ${n} ${n === 1 ? 'producto' : 'productos'}`,
    it: `Risultato: ${n} ${n === 1 ? 'prodotto' : 'prodotti'}`,
    pt: `Resultado: ${n} ${n === 1 ? 'produto' : 'produtos'}`,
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
