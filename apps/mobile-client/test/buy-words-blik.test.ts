import { describe, expect, it } from 'vitest';
import { buyWords, waysToPay } from '../src/screens/voucher/buyWords';

describe('BLIK is offered only by salons in Poland', () => {
  it('a salon selling in zlotys keeps its sentence', () => {
    for (const w of Object.values(buyWords)) expect(waysToPay(w.payHint, 'PLN')).toBe(w.payHint);
  });
  it('elsewhere every language has only cash and card', () => {
    const texts = Object.values(buyWords).flatMap((w) => [
      waysToPay(w.inSalonHint, 'USD'),
      waysToPay(w.payHint, 'EUR'),
    ]);
    for (const text of texts) expect(text).not.toMatch(/BLIK/i);
    expect(texts).toMatchInlineSnapshot(`
      [
        "Gotówką lub kartą. Karta podarunkowa zacznie działać po zapłacie.",
        "Zapłać gotówką lub kartą przy kasie. Karta podarunkowa zacznie działać od razu.",
        "Готівкою або карткою. Сертифікат запрацює після оплати.",
        "Оплатіть готівкою або карткою на касі. Сертифікат запрацює одразу.",
        "Наличными или картой. Сертификат включится после оплаты.",
        "Оплатите наличными или картой на кассе. Сертификат включится сразу.",
        "In cash or by card. The voucher works once it is paid for.",
        "Pay in cash or by card at the till. The voucher works at once.",
        "Nakit veya kart ile. Çek ödemeden sonra kullanılabilir.",
        "Kasada nakit veya kart ile ödeyin. Çek hemen kullanılabilir.",
        "Me para në dorë ose kartë. Kuponi vlen pas pagesës.",
        "Paguani me para në dorë ose kartë në arkë. Kuponi vlen menjëherë.",
        "Grynaisiais arba kortele. Dovanų kortelė pradės veikti sumokėjus.",
        "Sumokėkite kasoje grynaisiais arba kortele. Dovanų kortelė pradės veikti iš karto.",
        "Bar oder mit Karte. Die Geschenkkarte gilt nach der Zahlung.",
        "Zahlen Sie an der Kasse bar oder mit Karte. Die Geschenkkarte gilt sofort.",
        "En espèces ou par carte. La carte cadeau sera active après le paiement.",
        "Payez à la caisse en espèces ou par carte. La carte cadeau sera active aussitôt.",
        "En efectivo o con tarjeta. La tarjeta regalo funcionará después del pago.",
        "Pague en caja en efectivo o con tarjeta. La tarjeta regalo funcionará enseguida.",
        "In contanti o con carta. La carta regalo sarà attiva dopo il pagamento.",
        "Paghi alla cassa in contanti o con carta. La carta regalo sarà attiva subito.",
        "Em dinheiro ou com cartão. O cartão-oferta fica ativo após o pagamento.",
        "Pague na caixa em dinheiro ou com cartão. O cartão-oferta fica logo ativo.",
        "Skaidrā naudā vai ar karti. Dāvanu karte darbosies pēc apmaksas.",
        "Samaksājiet kasē skaidrā naudā vai ar karti. Dāvanu karte darbosies uzreiz.",
        "Sularahas või kaardiga. Kinkekaart hakkab kehtima pärast maksmist.",
        "Makske kassas sularahas või kaardiga. Kinkekaart hakkab kohe kehtima.",
        "Hotově nebo kartou. Poukaz začne platit po zaplacení.",
        "Zaplaťte u pokladny hotově nebo kartou. Poukaz začne platit hned.",
        "V hotovosti alebo kartou. Darčeková poukážka začne platiť po zaplatení.",
        "Zaplaťte pri pokladni v hotovosti alebo kartou. Darčeková poukážka začne platiť hneď.",
        "Contant of met pin. De cadeaubon is geldig zodra je hebt betaald.",
        "Betaal aan de kassa contant of met pin. De cadeaubon is direct geldig.",
        "Cu numerar sau cardul. Cardul cadou funcționează după plată.",
        "Plătiți la casă cu numerar sau cardul. Cardul cadou funcționează imediat.",
        "В брой или с карта. Ваучерът ще е валиден след плащането.",
        "Платете на касата в брой или с карта. Ваучерът ще е валиден веднага.",
        "Gotovinom ili karticom. Poklon bon vrijedi nakon plaćanja.",
        "Platite na blagajni gotovinom ili karticom. Poklon bon vrijedi odmah.",
        "Z gotovino ali s kartico. Darilni bon začne veljati po plačilu.",
        "Na blagajni plačajte z gotovino ali s kartico. Darilni bon začne veljati takoj.",
        "Kontant eller med kort. Gavekortet kan bruges, når det er betalt.",
        "Betal kontant eller med kort ved kassen. Gavekortet kan bruges med det samme.",
        "Kontant eller med kort. Presentkortet börjar gälla när det är betalt.",
        "Betala kontant eller med kort i kassan. Presentkortet börjar gälla direkt.",
        "Käteisellä tai kortilla. Lahjakortti toimii maksun jälkeen.",
        "Maksa kassalla käteisellä tai kortilla. Lahjakortti toimii heti.",
        "Με μετρητά ή κάρτα. Η δωροκάρτα ισχύει αφού πληρωθεί.",
        "Πληρώστε στο ταμείο με μετρητά ή κάρτα. Η δωροκάρτα θα ισχύει αμέσως.",
        "Készpénzzel vagy kártyával. Az ajándékkártya a fizetés után használható.",
        "Fizessen készpénzzel vagy kártyával a kasszánál. Az ajándékkártya azonnal használható lesz.",
      ]
    `);
  });
});
