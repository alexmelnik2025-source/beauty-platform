import type { Locale } from '../api';

export const basketWords = {
  pl: {
    priceChanged: 'Cena się zmieniła: było {before}, jest {now}.',
    totalChanged: 'Suma się zmieniła. Sprawdź ją i zamów ponownie.',
    soldOut: 'Usuń wyprzedane produkty, aby złożyć zamówienie.',
    countryFailed: 'Nie udało się sprawdzić kraju. Produkty zostały w koszyku.',
  },
  en: {
    priceChanged: 'The price has changed: it was {before}, now it is {now}.',
    totalChanged: 'The total has changed. Check it and order again.',
    soldOut: 'Remove the sold-out products to place your order.',
    countryFailed: 'We could not check your country. Your products are still in the basket.',
  },
  uk: {
    priceChanged: 'Ціна змінилася: було {before}, стало {now}.',
    totalChanged: 'Сума змінилася. Перевірте її та замовте ще раз.',
    soldOut: 'Видаліть розпродані товари, щоб оформити замовлення.',
    countryFailed: 'Не вдалося перевірити країну. Товари залишилися в кошику.',
  },
  ru: {
    priceChanged: 'Цена изменилась: было {before}, стало {now}.',
    totalChanged: 'Сумма изменилась. Проверьте её и закажите ещё раз.',
    soldOut: 'Уберите распроданные товары, чтобы оформить заказ.',
    countryFailed: 'Не удалось проверить страну. Товары остались в корзине.',
  },
  tr: {
    priceChanged: 'Fiyat değişti: önceki {before}, yeni {now}.',
    totalChanged: 'Toplam değişti. Kontrol edip yeniden sipariş verin.',
    soldOut: 'Sipariş vermek için tükenen ürünleri çıkarın.',
    countryFailed: 'Ülke kontrol edilemedi. Ürünleriniz sepette duruyor.',
  },
  sq: {
    priceChanged: 'Çmimi ndryshoi: ishte {before}, tani është {now}.',
    totalChanged: 'Shuma ndryshoi. Kontrollojeni dhe porositni përsëri.',
    soldOut: 'Hiqni produktet e shitura për të bërë porosinë.',
    countryFailed: 'Vendi nuk u kontrollua dot. Produktet mbetën në shportë.',
  },
} satisfies Record<
  Locale,
  Record<'priceChanged' | 'totalChanged' | 'soldOut' | 'countryFailed', string>
>;
