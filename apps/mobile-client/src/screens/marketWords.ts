import type { Locale } from '../api';
import { pluralForm } from '../plural';

const marketWords = {
  pl: {
    reserve: 'Odłóż na wizytę {when}',
    brand: 'Marka',
    salon: 'Salon',
    price: 'Cena',
    low: 'Cena rosnąco',
    high: 'Cena malejąco',
    at: 'Odbiór w {salon}',
    pickup: 'odbiór w salonie',
    one: 'produkt',
    few: 'produkty',
    other: 'produktów',
  },
  en: {
    reserve: 'Set aside for my visit on {when}',
    brand: 'Brand',
    salon: 'Salon',
    price: 'Price',
    low: 'Lowest price first',
    high: 'Highest price first',
    at: 'Pickup at {salon}',
    pickup: 'salon pickup',
    one: 'product',
    few: 'products',
    other: 'products',
  },
  uk: {
    reserve: 'Відкласти до візиту {when}',
    brand: 'Бренд',
    salon: 'Салон',
    price: 'Ціна',
    low: 'Спочатку дешевші',
    high: 'Спочатку дорожчі',
    at: 'Самовивіз із {salon}',
    pickup: 'самовивіз із салону',
    one: 'товар',
    few: 'товари',
    other: 'товарів',
  },
  ru: {
    reserve: 'Отложить к визиту {when}',
    brand: 'Бренд',
    salon: 'Салон',
    price: 'Цена',
    low: 'Сначала дешевле',
    high: 'Сначала дороже',
    at: 'Самовывоз из {salon}',
    pickup: 'самовывоз из салона',
    one: 'товар',
    few: 'товара',
    other: 'товаров',
  },
  tr: {
    reserve: '{when} tarihindeki randevum için ayır',
    brand: 'Marka',
    salon: 'Salon',
    price: 'Fiyat',
    low: 'Artan fiyat',
    high: 'Azalan fiyat',
    at: '{salon} salonundan teslim',
    pickup: 'salondan teslim',
    one: 'ürün',
    few: 'ürün',
    other: 'ürün',
  },
  sq: {
    reserve: 'Rezervo për vizitën më {when}',
    brand: 'Marka',
    salon: 'Salloni',
    price: 'Çmimi',
    low: 'Çmimi në rritje',
    high: 'Çmimi në zbritje',
    at: 'Tërheqje te {salon}',
    pickup: 'tërheqje në sallon',
    one: 'produkt',
    few: 'produkte',
    other: 'produkte',
  },
} satisfies Record<
  Locale,
  Record<
    | 'reserve'
    | 'brand'
    | 'salon'
    | 'price'
    | 'low'
    | 'high'
    | 'at'
    | 'pickup'
    | 'one'
    | 'few'
    | 'other',
    string
  >
>;

export function marketSummary(locale: Locale, count: number) {
  const words = marketWords[locale];
  const plural = pluralForm(locale, count);
  const noun = plural === 'one' ? words.one : plural === 'few' ? words.few : words.other;
  return `${count} ${noun} · ${words.pickup}`;
}

export { marketWords };
