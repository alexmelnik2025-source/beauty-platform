import type { Locale } from '../api';

export const visitProductsWords = {
  pl: { title: 'Czym Cię stylizowaliśmy', pickup: 'Odłóż do odbioru w salonie' },
  en: { title: 'What we styled you with', pickup: 'Reserve for salon pickup' },
  uk: { title: 'Засоби, які ми використали', pickup: 'Відкласти для отримання в салоні' },
  ru: { title: 'Средства, которые мы использовали', pickup: 'Отложить для получения в салоне' },
  sq: {
    title: 'Produktet që përdorëm për stilimin tënd',
    pickup: 'Rezervo për ta marrë në sallon',
  },
  tr: {
    title: 'Saçınıza şekil verirken kullandığımız ürünler',
    pickup: 'Salondan almak için ayırt',
  },
} satisfies Record<Locale, { title: string; pickup: string }>;
