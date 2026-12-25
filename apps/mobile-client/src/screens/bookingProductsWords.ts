import type { Locale } from '../api';

export const bookingProductsWords = {
  pl: {
    removed: 'Usunięto niedostępne produkty: {names}.',
    heading: 'Odłożyć produkty dla Ciebie?',
    hint: 'Przygotujemy je na wizytę. Kupisz po usłudze, cena usługi się nie zmieni.',
    previous: 'Czym Cię stylizowaliśmy ostatnio',
    buyMore: 'Kup więcej produktów',
    more: 'Więcej produktów',
    all: 'Wszystkie produkty salonu',
    after: '{amount} po usłudze',
    delivery: 'Zamów z dostawą',
    back: 'Wróć do wizyty',
  },
  en: {
    removed: 'Unavailable items removed: {names}.',
    heading: 'Set products aside for you?',
    hint: 'Your stylist will prepare them for your visit. Buy them after the service. The service price stays the same.',
    previous: 'What we styled your hair with last time',
    buyMore: 'Buy more products',
    more: 'More products',
    all: 'All salon products',
    after: '{amount} after the service',
    delivery: 'Order for delivery',
    back: 'Back to visit',
  },
  uk: {
    removed: 'Недоступні товари вилучено: {names}.',
    heading: 'Відкласти товари для вас',
    hint: 'Майстер підготує їх до візиту. Купите після послуги, ціна послуги не зміниться.',
    previous: 'Чим вам робили укладку минулого разу',
    buyMore: 'Купити ще товари',
    more: 'Ще товари',
    all: 'Усі товари салону',
    after: '{amount} після послуги',
    delivery: 'Замовити з доставкою',
    back: 'Назад до візиту',
  },
  ru: {
    removed: 'Убрали недоступные товары: {names}.',
    heading: 'Отложить товары для вас',
    hint: 'Мастер подготовит их к визиту. Купите после услуги, цена услуги не изменится.',
    previous: 'Чем вас укладывали в прошлый раз',
    buyMore: 'Купить ещё товары',
    more: 'Ещё товары',
    all: 'Все товары салона',
    after: '{amount} после услуги',
    delivery: 'Заказать с доставкой',
    back: 'Вернуться к визиту',
  },
  tr: {
    removed: 'Stokta olmayan ürünler kaldırıldı: {names}.',
    heading: 'Sizin için ürün ayıralım mı?',
    hint: 'Uzmanınız ürünleri randevunuz için hazırlayacak. Hizmetten sonra satın alabilirsiniz. Hizmet ücreti değişmez.',
    previous: 'Geçen sefer saçınıza şekil verirken kullandığımız ürünler',
    buyMore: 'Daha fazla ürün satın al',
    more: 'Diğer ürünler',
    all: 'Salonun tüm ürünleri',
    after: 'Hizmetten sonra {amount}',
    delivery: 'Kuryeyle sipariş ver',
    back: 'Randevuya dön',
  },
  sq: {
    removed: 'U hoqën produktet e padisponueshme: {names}.',
    heading: 'Të rezervojmë produkte për ty?',
    hint: 'Stilisti do t’i përgatisë për vizitën tënde. Mund t’i blesh pas shërbimit. Çmimi i shërbimit nuk ndryshon.',
    previous: 'Produktet që përdorëm për stilimin tënd herën e fundit',
    buyMore: 'Bli më shumë produkte',
    more: 'Produkte të tjera',
    all: 'Të gjitha produktet e sallonit',
    after: '{amount} pas shërbimit',
    delivery: 'Porosit me dërgesë',
    back: 'Kthehu te vizita',
  },
} satisfies Record<
  Locale,
  Record<
    | 'removed'
    | 'heading'
    | 'hint'
    | 'previous'
    | 'buyMore'
    | 'more'
    | 'all'
    | 'after'
    | 'delivery'
    | 'back',
    string
  >
>;
