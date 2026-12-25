import type { Locale } from '../api';
import { pluralForm } from '../plural';

const marketWords = {
  pl: {
    mySalon: 'Mój salon',
    allSalons: 'Wszystkie salony',
    apply: 'Zastosuj',
    recommended: 'Polecane',
    saved: 'Ulubione produkty',
    save: 'Dodaj do ulubionych',
    unsave: 'Usuń z ulubionych',
    filters: 'Filtry',
    available: 'Dostępne',
    show: 'Pokaż {count}',
    min: 'od',
    max: 'do',
    where: 'Gdzie kupić',
    nearest: 'Najbliżej',
    cheapest: 'Najtaniej',
    stock: 'jest',
    sold: 'brak',
    add: 'Do koszyka',
    added: 'W koszyku',
    choose: 'Wybierz salon',
    courier: 'Kurier',
    noSaved: 'Brak zapisanych produktów',
    noDistance: 'Nie udało się ustalić odległości.',
    reserve: 'Odłóż na wizytę {when}',
    brand: 'Marka',
    salon: 'Salon',
    price: 'Cena',
    sort: 'Sortowanie',
    defaultOrder: 'Domyślnie',
    findBrand: 'Szukaj marki',
    low: 'Cena rosnąco',
    high: 'Cena malejąco',
    at: 'Odbiór w {salon}',
    pickup: 'odbiór w punkcie',
    one: 'produkt',
    few: 'produkty',
    other: 'produktów',
  },
  en: {
    mySalon: 'My salon',
    allSalons: 'All salons',
    apply: 'Apply',
    recommended: 'Recommended',
    saved: 'Favorite products',
    save: 'Save to favorites',
    unsave: 'Remove from favorites',
    filters: 'Filters',
    available: 'In stock',
    show: 'Show {count}',
    min: 'from',
    max: 'to',
    where: 'Where to buy',
    nearest: 'Nearest',
    cheapest: 'Cheapest',
    stock: 'In stock',
    sold: 'Sold out',
    add: 'Add to basket',
    added: 'In basket',
    choose: 'Choose a salon',
    courier: 'Courier',
    noSaved: 'No saved products',
    noDistance: 'Distances are unavailable.',
    reserve: 'Set aside for my visit on {when}',
    brand: 'Brand',
    salon: 'Salon',
    price: 'Price',
    sort: 'Sort',
    defaultOrder: 'Default',
    findBrand: 'Search brands',
    low: 'Lowest price first',
    high: 'Highest price first',
    at: 'Pickup at {salon}',
    pickup: 'pickup at a collection point',
    one: 'product',
    few: 'products',
    other: 'products',
  },
  uk: {
    mySalon: 'Мій салон',
    allSalons: 'Усі салони',
    apply: 'Застосувати',
    recommended: 'Рекомендуємо',
    saved: 'Обрані товари',
    save: 'Додати до обраного',
    unsave: 'Видалити з обраного',
    filters: 'Фільтри',
    available: 'У наявності',
    show: 'Показати {count}',
    min: 'від',
    max: 'до',
    where: 'Де купити',
    nearest: 'Найближчі',
    cheapest: 'Найдешевше',
    stock: 'Є',
    sold: 'Немає',
    add: 'До кошика',
    added: 'У кошику',
    choose: 'Оберіть салон',
    courier: 'Кур’єр',
    noSaved: 'Немає збережених товарів',
    noDistance: 'Не вдалося визначити відстань.',
    reserve: 'Відкласти до візиту {when}',
    brand: 'Бренд',
    salon: 'Салон',
    price: 'Ціна',
    sort: 'Сортування',
    defaultOrder: 'За замовчуванням',
    findBrand: 'Знайти бренд',
    low: 'Спочатку дешевші',
    high: 'Спочатку дорожчі',
    at: 'Самовивіз із {salon}',
    pickup: 'забрати в пункті',
    one: 'товар',
    few: 'товари',
    other: 'товарів',
  },
  ru: {
    mySalon: 'Мой салон',
    allSalons: 'Все салоны',
    apply: 'Применить',
    recommended: 'Рекомендуем',
    saved: 'Избранные товары',
    save: 'Добавить в избранное',
    unsave: 'Убрать из избранного',
    filters: 'Фильтры',
    available: 'В наличии',
    show: 'Показать {count}',
    min: 'от',
    max: 'до',
    where: 'Где купить',
    nearest: 'Ближе',
    cheapest: 'Дешевле',
    stock: 'Есть',
    sold: 'Нет',
    add: 'В корзину',
    added: 'В корзине',
    choose: 'Выберите салон',
    courier: 'Курьер',
    noSaved: 'Нет сохранённых товаров',
    noDistance: 'Не удалось определить расстояние.',
    reserve: 'Отложить к визиту {when}',
    brand: 'Бренд',
    salon: 'Салон',
    price: 'Цена',
    sort: 'Сортировка',
    defaultOrder: 'По умолчанию',
    findBrand: 'Найти бренд',
    low: 'Сначала дешевле',
    high: 'Сначала дороже',
    at: 'Самовывоз из {salon}',
    pickup: 'забрать в пункте',
    one: 'товар',
    few: 'товара',
    other: 'товаров',
  },
  tr: {
    mySalon: 'Salonum',
    allSalons: 'Tüm salonlar',
    apply: 'Uygula',
    recommended: 'Önerilenler',
    saved: 'Favori ürünler',
    save: 'Favorilere ekle',
    unsave: 'Favorilerden çıkar',
    filters: 'Filtreler',
    available: 'Stokta',
    show: '{count} göster',
    min: 'En az',
    max: 'En çok',
    where: 'Nereden alınır',
    nearest: 'En yakın',
    cheapest: 'En ucuz',
    stock: 'Var',
    sold: 'Yok',
    add: 'Sepete ekle',
    added: 'Sepette',
    choose: 'Salon seç',
    courier: 'Kurye',
    noSaved: 'Kayıtlı ürün yok',
    noDistance: 'Mesafe belirlenemedi.',
    reserve: '{when} tarihindeki randevum için ayır',
    brand: 'Marka',
    salon: 'Salon',
    price: 'Fiyat',
    sort: 'Sıralama',
    defaultOrder: 'Varsayılan',
    findBrand: 'Marka ara',
    low: 'Artan fiyat',
    high: 'Azalan fiyat',
    at: '{salon} salonundan teslim',
    pickup: 'teslim noktasından al',
    one: 'ürün',
    few: 'ürün',
    other: 'ürün',
  },
  sq: {
    mySalon: 'Salloni im',
    allSalons: 'Të gjitha sallonet',
    apply: 'Zbato',
    recommended: 'Të rekomanduara',
    saved: 'Produktet e preferuara',
    save: 'Shto te të preferuarat',
    unsave: 'Hiq nga të preferuarat',
    filters: 'Filtrat',
    available: 'Në gjendje',
    show: 'Shfaq {count}',
    min: 'nga',
    max: 'deri në',
    where: 'Ku të blesh',
    nearest: 'Më afër',
    cheapest: 'Më lirë',
    stock: 'Ka',
    sold: 'S’ka',
    add: 'Në shportë',
    added: 'Në shportën tënde',
    choose: 'Zgjidh sallonin',
    courier: 'Korrier',
    noSaved: 'Nuk ka produkte të ruajtura',
    noDistance: 'Distanca nuk mund të përcaktohej.',
    reserve: 'Rezervo për vizitën më {when}',
    brand: 'Marka',
    salon: 'Salloni',
    price: 'Çmimi',
    sort: 'Renditja',
    defaultOrder: 'E parazgjedhur',
    findBrand: 'Kërko markë',
    low: 'Çmimi në rritje',
    high: 'Çmimi në zbritje',
    at: 'Tërheqje te {salon}',
    pickup: 'tërheqje në pikë',
    one: 'produkt',
    few: 'produkte',
    other: 'produkte',
  },
} satisfies Record<
  Locale,
  Record<
    | 'mySalon'
    | 'allSalons'
    | 'recommended'
    | 'saved'
    | 'save'
    | 'unsave'
    | 'filters'
    | 'available'
    | 'apply'
    | 'show'
    | 'min'
    | 'max'
    | 'where'
    | 'nearest'
    | 'cheapest'
    | 'stock'
    | 'sold'
    | 'add'
    | 'added'
    | 'choose'
    | 'courier'
    | 'noSaved'
    | 'noDistance'
    | 'reserve'
    | 'brand'
    | 'salon'
    | 'price'
    | 'sort'
    | 'defaultOrder'
    | 'findBrand'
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

export function productCount(locale: Locale, count: number) {
  const words = marketWords[locale];
  const plural = pluralForm(locale, count);
  const noun = plural === 'one' ? words.one : plural === 'few' ? words.few : words.other;
  return `${count} ${noun}`;
}

export function marketSummary(locale: Locale, count: number) {
  return `${productCount(locale, count)} · ${marketWords[locale].pickup}`;
}

export { marketWords };
