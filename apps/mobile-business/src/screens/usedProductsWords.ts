import type { Locale } from '../api';

export const usedProductsWords = {
  pl: {
    title: 'Użyte produkty',
    hint: 'Po wizycie klient dowie się, czego użyto podczas usługi, a aplikacja zaproponuje mu zakup u Was.',
    search: 'Szukaj lub wpisz kod kreskowy',
    done: 'Gotowe · {n}',
    info: 'Informacja',
    aside: 'Klient odłożył produkt',
    asideMany: 'Klient odłożył produkty',
    handed: 'Wydany',
  },
  en: {
    title: 'Products used',
    hint: 'After the visit, the client will see which products were used during the service and the app will suggest buying them from you.',
    search: 'Search or enter a barcode',
    done: 'Done · {n}',
    info: 'Information',
    aside: 'The client put a product aside',
    asideMany: 'The client put products aside',
    handed: 'Handed over',
  },
  uk: {
    title: 'Що використовували',
    hint: 'Після візиту клієнт дізнається, які засоби використовували під час послуги, і застосунок запропонує купити їх у вас.',
    search: 'Пошук або штрихкод',
    done: 'Готово · {n}',
    info: 'Пояснення',
    aside: 'Клієнт відклав товар',
    asideMany: 'Клієнт відклав товари',
    handed: 'Видано',
  },
  ru: {
    title: 'Что использовали',
    hint: 'После визита клиент узнает, что использовали во время услуги, и приложение предложит купить это у вас.',
    search: 'Поиск или штрихкод',
    done: 'Готово · {n}',
    info: 'Пояснение',
    aside: 'Клиент отложил товар',
    asideMany: 'Клиент отложил товары',
    handed: 'Выдан',
  },
} satisfies Record<Locale, Record<string, string>>;
