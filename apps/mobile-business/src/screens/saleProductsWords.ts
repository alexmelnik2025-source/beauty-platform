import type { Locale } from '../api';

export const saleProductsWords = {
  pl: {
    add: '+ Produkt',
    title: 'Produkt',
    none: 'brak w magazynie',
    held: 'wszystko odłożone dla klientów',
    added: 'dodano: {n}',
  },
  en: {
    add: '+ Product',
    title: 'Product',
    none: 'out of stock',
    held: 'all put aside for clients',
    added: 'added: {n}',
  },
  uk: {
    add: '+ Товар',
    title: 'Товар',
    none: 'немає в наявності',
    held: 'усе відкладено для клієнтів',
    added: 'додано: {n}',
  },
  ru: {
    add: '+ Товар',
    title: 'Товар',
    none: 'нет в наличии',
    held: 'всё отложено для клиентов',
    added: 'добавлено: {n}',
  },
} satisfies Record<Locale, Record<string, string>>;

export type SaleProductsWords = (typeof saleProductsWords)[Locale];
