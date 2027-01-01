import type { Locale } from '../api';

export const saleProductsWords = {
  pl: {
    sale: 'Sprzedaż',
    ask: 'Co sprzedano?',
    addSum: 'Dodaj · {amount}',
    addNone: 'Wybierz produkt',
    by: 'specjalista {name}',
    add: '+ Produkt',
    title: 'Produkt',
    none: 'brak w magazynie',
    held: 'wszystko odłożone dla klientów',
    added: 'dodano: {n}',
  },
  en: {
    sale: 'Sale',
    ask: 'What was sold?',
    addSum: 'Add · {amount}',
    addNone: 'Choose a product',
    by: 'specialist {name}',
    add: '+ Product',
    title: 'Product',
    none: 'out of stock',
    held: 'all put aside for clients',
    added: 'added: {n}',
  },
  uk: {
    sale: 'Продаж',
    ask: 'Що продали?',
    addSum: 'Додати · {amount}',
    addNone: 'Виберіть товар',
    by: 'майстер {name}',
    add: '+ Товар',
    title: 'Товар',
    none: 'немає в наявності',
    held: 'усе відкладено для клієнтів',
    added: 'додано: {n}',
  },
  ru: {
    sale: 'Продажа',
    ask: 'Что продали?',
    addSum: 'Добавить · {amount}',
    addNone: 'Выберите товар',
    by: 'мастер {name}',
    add: '+ Товар',
    title: 'Товар',
    none: 'нет в наличии',
    held: 'всё отложено для клиентов',
    added: 'добавлено: {n}',
  },
} satisfies Record<Locale, Record<string, string>>;

export type SaleProductsWords = (typeof saleProductsWords)[Locale];
