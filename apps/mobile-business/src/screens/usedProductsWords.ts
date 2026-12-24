import type { Locale } from '../api';

export const usedProductsWords = {
  pl: {
    title: 'Użyte produkty',
    hint: 'Po wizycie klient dowie się, czego użyto podczas usługi, a aplikacja zaproponuje mu zakup u Was.',
    mark: '+ Zaznacz produkty',
    more: '+ Dodaj kolejne',
    search: 'Szukaj lub wpisz kod kreskowy',
    done: 'Gotowe · {n}',
  },
  en: {
    title: 'Products used',
    hint: 'After the visit, the client will see which products were used during the service and the app will suggest buying them from you.',
    mark: '+ Select products',
    more: '+ Add more',
    search: 'Search or enter a barcode',
    done: 'Done · {n}',
  },
  uk: {
    title: 'Що використовували',
    hint: 'Після візиту клієнт дізнається, які засоби використовували під час послуги, і застосунок запропонує купити їх у вас.',
    mark: '+ Позначити засоби',
    more: '+ Додати ще',
    search: 'Пошук або штрихкод',
    done: 'Готово · {n}',
  },
  ru: {
    title: 'Что использовали',
    hint: 'После визита клиент узнает, что использовали во время услуги, и приложение предложит купить это у вас.',
    mark: '+ Отметить средства',
    more: '+ Добавить ещё',
    search: 'Поиск или штрихкод',
    done: 'Готово · {n}',
  },
} satisfies Record<Locale, Record<string, string>>;
