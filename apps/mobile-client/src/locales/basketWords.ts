import type { Locale } from '../api';
import { americanWords } from '../us';

export const basketWords = {
  pl: {
    priceChanged: 'Cena się zmieniła: było {before}, jest {now}.',
    totalChanged: 'Suma się zmieniła. Sprawdź ją i zamów ponownie.',
    soldOut: 'Usuń wyprzedane produkty, aby złożyć zamówienie.',
    countryFailed: 'Nie udało się sprawdzić kraju. Produkty zostały w koszyku.',
  },
  en: americanWords(
    {
      priceChanged: 'The price has changed: it was {before}, now it is {now}.',
      totalChanged: 'The total has changed. Check it and order again.',
      soldOut: 'Remove the sold-out products to place your order.',
      countryFailed: 'We could not check your country. Your products are still in the basket.',
    },
    { countryFailed: 'We could not check your country. Your products are still in the cart.' },
  ),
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
  es: americanWords(
    {
      priceChanged: 'El precio ha cambiado: antes {before}, ahora {now}.',
      totalChanged: 'El total ha cambiado. Revíselo y haga el pedido de nuevo.',
      soldOut: 'Quite los productos agotados para hacer el pedido.',
      countryFailed: 'No se ha podido comprobar el país. Los productos siguen en la cesta.',
    },
    { countryFailed: 'No se ha podido verificar el país. Los productos siguen en el carrito.' },
  ),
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
  lv: {
    priceChanged: 'Cena ir mainījusies: bija {before}, tagad {now}.',
    totalChanged: 'Summa ir mainījusies. Pārbaudiet to un pasūtiet vēlreiz.',
    soldOut: 'Lai pasūtītu, izņemiet izpārdotās preces.',
    countryFailed: 'Neizdevās pārbaudīt valsti. Preces palika grozā.',
  },
  et: {
    priceChanged: 'Hind on muutunud: oli {before}, nüüd {now}.',
    totalChanged: 'Summa on muutunud. Kontrollige see üle ja tellige uuesti.',
    soldOut: 'Tellimiseks eemaldage otsas olevad tooted.',
    countryFailed: 'Riigi kontrollimine ebaõnnestus. Tooted jäid ostukorvi alles.',
  },
  cs: {
    priceChanged: 'Cena se změnila: bylo {before}, teď je {now}.',
    totalChanged: 'Celková částka se změnila. Zkontrolujte ji a objednejte znovu.',
    soldOut: 'Chcete-li objednat, odeberte vyprodané produkty.',
    countryFailed: 'Zemi se nepodařilo ověřit. Produkty zůstaly v košíku.',
  },
  sk: {
    priceChanged: 'Cena sa zmenila: bola {before}, teraz je {now}.',
    totalChanged: 'Suma sa zmenila. Skontrolujte ju a objednajte znova.',
    soldOut: 'Ak chcete objednať, odstráňte vypredané produkty.',
    countryFailed: 'Krajinu sa nepodarilo overiť. Produkty zostali v košíku.',
  },
  nl: {
    priceChanged: 'De prijs is gewijzigd: eerst {before}, nu {now}.',
    totalChanged: 'Het totaal is gewijzigd. Controleer het en bestel opnieuw.',
    soldOut: 'Verwijder uitverkochte producten om te bestellen.',
    countryFailed: 'Het land controleren is niet gelukt. Je producten staan nog in je winkelmand.',
  },
  ro: {
    priceChanged: 'Prețul s-a schimbat: era {before}, acum este {now}.',
    totalChanged: 'Totalul s-a schimbat. Verificați-l și comandați din nou.',
    soldOut: 'Scoateți produsele epuizate ca să plasați comanda.',
    countryFailed: 'Țara nu a putut fi verificată. Produsele au rămas în coș.',
  },
  bg: {
    priceChanged: 'Цената се промени: беше {before}, сега е {now}.',
    totalChanged: 'Общата сума се промени. Проверете я и поръчайте отново.',
    soldOut: 'Премахнете изчерпаните продукти, за да поръчате.',
    countryFailed: 'Държавата не можа да се провери. Продуктите останаха в количката.',
  },
  hr: {
    priceChanged: 'Cijena se promijenila: bila je {before}, sada je {now}.',
    totalChanged: 'Ukupan iznos se promijenio. Provjerite ga i ponovno naručite.',
    soldOut: 'Uklonite rasprodane proizvode da biste naručili.',
    countryFailed: 'Državu nije moguće provjeriti. Proizvodi su ostali u košarici.',
  },
  sl: {
    priceChanged: 'Cena se je spremenila: prej {before}, zdaj {now}.',
    totalChanged: 'Skupni znesek se je spremenil. Preverite ga in znova naročite.',
    soldOut: 'Za oddajo naročila odstranite razprodane izdelke.',
    countryFailed: 'Države ni bilo mogoče preveriti. Izdelki so ostali v košarici.',
  },
  da: {
    priceChanged: 'Prisen er ændret: den var {before}, nu er den {now}.',
    totalChanged: 'Det samlede beløb er ændret. Tjek det, og bestil igen.',
    soldOut: 'Fjern udsolgte varer for at bestille.',
    countryFailed: 'Landet kunne ikke tjekkes. Varerne ligger stadig i kurven.',
  },
  sv: {
    priceChanged: 'Priset har ändrats: det var {before}, nu är det {now}.',
    totalChanged: 'Summan har ändrats. Kontrollera den och beställ igen.',
    soldOut: 'Ta bort slutsålda produkter för att kunna beställa.',
    countryFailed: 'Det gick inte att kontrollera landet. Produkterna ligger kvar i varukorgen.',
  },
  fi: {
    priceChanged: 'Hinta on muuttunut: ennen {before}, nyt {now}.',
    totalChanged: 'Loppusumma on muuttunut. Tarkista se ja tilaa uudelleen.',
    soldOut: 'Poista loppuunmyydyt tuotteet, niin voit tilata.',
    countryFailed: 'Maata ei voitu tarkistaa. Tuotteet ovat yhä ostoskorissa.',
  },
  el: {
    priceChanged: 'Η τιμή άλλαξε: ήταν {before}, τώρα είναι {now}.',
    totalChanged: 'Το σύνολο άλλαξε. Ελέγξτε το και παραγγείλετε ξανά.',
    soldOut: 'Αφαιρέστε τα εξαντλημένα προϊόντα για να παραγγείλετε.',
    countryFailed: 'Ο έλεγχος της χώρας απέτυχε. Τα προϊόντα έμειναν στο καλάθι.',
  },
  hu: {
    priceChanged: 'Az ár megváltozott: eddig {before}, most {now}.',
    totalChanged: 'A végösszeg megváltozott. Ellenőrizze, és rendelje meg újra.',
    soldOut: 'A rendeléshez távolítsa el az elfogyott termékeket.',
    countryFailed: 'Nem sikerült ellenőrizni az országot. A termékek a kosárban maradtak.',
  },
} satisfies Record<
  Locale,
  Record<'priceChanged' | 'totalChanged' | 'soldOut' | 'countryFailed', string>
>;
