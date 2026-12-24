import type { Locale } from '../api';

export const visitProductsWords = {
  pl: {
    picker: 'Dodaj produkt',
    search: 'Nazwa lub marka',
    clear: 'Wyczyść wyszukiwanie',
    close: 'Zamknij',
    noResults: 'Nie znaleziono produktów',
    count: 'Na wizytę: {n}',
    payment: '{amount}, płatność w salonie',
    done: 'Gotowe',
    empty: 'Brak produktów do odbioru.',
    title: 'Czym Cię stylizowaliśmy',
    pickup: 'Odłóż do odbioru w salonie',
  },
  en: {
    picker: 'Add product',
    search: 'Name or brand',
    clear: 'Clear search',
    close: 'Close',
    noResults: 'No products found',
    count: 'For this visit: {n}',
    payment: '{amount}, pay at the salon',
    done: 'Done',
    empty: 'No products to pick up.',
    title: 'What we styled you with',
    pickup: 'Reserve for salon pickup',
  },
  uk: {
    picker: 'Додати товар',
    search: 'Назва або бренд',
    clear: 'Очистити пошук',
    close: 'Закрити',
    noResults: 'Товарів не знайдено',
    count: 'До візиту: {n}',
    payment: '{amount}, оплата в салоні',
    done: 'Готово',
    empty: 'Немає товарів для отримання.',
    title: 'Засоби, які ми використали',
    pickup: 'Відкласти для отримання в салоні',
  },
  ru: {
    picker: 'Добавить товар',
    search: 'Название или бренд',
    clear: 'Очистить поиск',
    close: 'Закрыть',
    noResults: 'Товары не найдены',
    count: 'К визиту: {n}',
    payment: '{amount}, оплата в салоне',
    done: 'Готово',
    empty: 'Нет товаров для получения.',
    title: 'Средства, которые мы использовали',
    pickup: 'Отложить для получения в салоне',
  },
  sq: {
    picker: 'Shto produkt',
    search: 'Emri ose marka',
    clear: 'Pastro kërkimin',
    close: 'Mbyll',
    noResults: 'Nuk u gjet asnjë produkt',
    count: 'Për vizitën: {n}',
    payment: '{amount}, pagesa në sallon',
    done: 'U krye',
    empty: 'Nuk ka produkte për të marrë.',
    title: 'Produktet që përdorëm për stilimin tënd',
    pickup: 'Rezervo për ta marrë në sallon',
  },
  tr: {
    picker: 'Ürün ekle',
    search: 'Ad veya marka',
    clear: 'Aramayı temizle',
    close: 'Kapat',
    noResults: 'Ürün bulunamadı',
    count: 'Randevu için: {n}',
    payment: '{amount}, salonda ödeme',
    done: 'Tamam',
    empty: 'Teslim alınacak ürün yok.',
    title: 'Saçınıza şekil verirken kullandığımız ürünler',
    pickup: 'Salondan almak için ayırt',
  },
} satisfies Record<
  Locale,
  {
    empty: string;
    title: string;
    pickup: string;
    picker: string;
    search: string;
    clear: string;
    close: string;
    noResults: string;
    count: string;
    payment: string;
    done: string;
  }
>;
