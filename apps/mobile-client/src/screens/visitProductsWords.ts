import type { Locale } from '../api';

export const visitProductsWords = {
  pl: {
    empty: 'Brak produktów do odbioru.',
    title: 'Czym Cię stylizowaliśmy',
    pickup: 'Odłóż do odbioru w salonie',
  },
  en: {
    empty: 'No products to pick up.',
    title: 'What we styled you with',
    pickup: 'Reserve for salon pickup',
  },
  uk: {
    empty: 'Немає товарів для отримання.',
    title: 'Засоби, які ми використали',
    pickup: 'Відкласти для отримання в салоні',
  },
  ru: {
    empty: 'Нет товаров для получения.',
    title: 'Средства, которые мы использовали',
    pickup: 'Отложить для получения в салоне',
  },
  sq: {
    empty: 'Nuk ka produkte për të marrë.',
    title: 'Produktet që përdorëm për stilimin tënd',
    pickup: 'Rezervo për ta marrë në sallon',
  },
  tr: {
    empty: 'Teslim alınacak ürün yok.',
    title: 'Saçınıza şekil verirken kullandığımız ürünler',
    pickup: 'Salondan almak için ayırt',
  },
} satisfies Record<Locale, { empty: string; title: string; pickup: string }>;
