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
  lt: {
    priceChanged: 'Kaina pasikeitė: buvo {before}, dabar {now}.',
    totalChanged: 'Suma pasikeitė. Patikrinkite ją ir užsakykite dar kartą.',
    soldOut: 'Norėdami užsakyti, pašalinkite išparduotas prekes.',
    countryFailed: 'Šalies patikrinti nepavyko. Prekės liko krepšelyje.',
  },
  de: {
    priceChanged: 'Der Preis hat sich geändert: vorher {before}, jetzt {now}.',
    totalChanged: 'Die Summe hat sich geändert. Prüfen Sie sie und bestellen Sie erneut.',
    soldOut: 'Entfernen Sie ausverkaufte Produkte, um zu bestellen.',
    countryFailed: 'Das Land konnte nicht geprüft werden. Die Produkte sind noch im Warenkorb.',
  },
  fr: {
    priceChanged: 'Le prix a changé : {before} avant, {now} maintenant.',
    totalChanged: 'Le total a changé. Vérifiez-le et commandez à nouveau.',
    soldOut: 'Retirez les produits épuisés pour commander.',
    countryFailed: 'Impossible de vérifier le pays. Les produits sont restés dans le panier.',
  },
  es: {
    priceChanged: 'El precio ha cambiado: antes {before}, ahora {now}.',
    totalChanged: 'El total ha cambiado. Revíselo y haga el pedido de nuevo.',
    soldOut: 'Quite los productos agotados para hacer el pedido.',
    countryFailed: 'No se ha podido comprobar el país. Los productos siguen en la cesta.',
  },
  it: {
    priceChanged: 'Il prezzo è cambiato: prima {before}, ora {now}.',
    totalChanged: 'Il totale è cambiato. Lo controlli e ordini di nuovo.',
    soldOut: 'Rimuova i prodotti esauriti per ordinare.',
    countryFailed: 'Impossibile verificare il Paese. I prodotti sono rimasti nel carrello.',
  },
  pt: {
    priceChanged: 'O preço mudou: antes {before}, agora {now}.',
    totalChanged: 'O total mudou. Verifique-o e encomende novamente.',
    soldOut: 'Remova os produtos esgotados para encomendar.',
    countryFailed: 'Não foi possível verificar o país. Os produtos continuam no carrinho.',
  },
} satisfies Record<
  Locale,
  Record<'priceChanged' | 'totalChanged' | 'soldOut' | 'countryFailed', string>
>;
