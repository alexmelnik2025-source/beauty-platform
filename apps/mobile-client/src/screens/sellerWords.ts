import type { Locale } from '../api';

/** N64 "Gdzie kupić" (docs/vibni/market-05-prodavcy.png, the left screen). */
export const sellerWords = {
  pl: {
    fastest: 'Najszybciej',
    pickup: 'odbiór w salonie',
    from: 'odbiór od: {when}',
    visit: 'przy wizycie: {when}',
    withCourier: '{price} + kurier {fee}',
    courierTime: 'termin podaje sprzedawca',
    noTimes: 'Nie udało się ustalić godzin odbioru.',
    bySum: 'Cena obejmuje dostawę. Kolejność: suma do zapłaty. Nikt nie płaci za wyższe miejsce.',
    byTime:
      'Cena obejmuje dostawę. Kolejność: najbliższy odbiór. Nikt nie płaci za wyższe miejsce.',
    byDistance:
      'Cena obejmuje dostawę. Kolejność: odległość do salonu. Nikt nie płaci za wyższe miejsce.',
  },
  en: {
    fastest: 'Fastest',
    pickup: 'pick up at the salon',
    from: 'pickup from: {when}',
    visit: 'at your visit: {when}',
    withCourier: '{price} + courier {fee}',
    courierTime: 'the seller sets the date',
    noTimes: 'Could not read the pickup times.',
    bySum: 'The price includes delivery. Order: total to pay. Nobody pays for a higher place.',
    byTime: 'The price includes delivery. Order: earliest pickup. Nobody pays for a higher place.',
    byDistance:
      'The price includes delivery. Order: distance to the salon. Nobody pays for a higher place.',
  },
  uk: {
    fastest: 'Найшвидше',
    pickup: 'забрати в салоні',
    from: 'забрати від: {when}',
    visit: 'під час візиту: {when}',
    withCourier: '{price} + кур’єр {fee}',
    courierTime: 'термін повідомляє продавець',
    noTimes: 'Не вдалося визначити години отримання.',
    bySum: 'Ціна включає доставку. Порядок: сума до сплати. Ніхто не платить за вище місце.',
    byTime: 'Ціна включає доставку. Порядок: найближче отримання. Ніхто не платить за вище місце.',
    byDistance:
      'Ціна включає доставку. Порядок: відстань до салону. Ніхто не платить за вище місце.',
  },
  ru: {
    fastest: 'Быстрее всего',
    pickup: 'забрать в салоне',
    from: 'забрать с: {when}',
    visit: 'на визите: {when}',
    withCourier: '{price} + курьер {fee}',
    courierTime: 'срок сообщает продавец',
    noTimes: 'Не удалось узнать время получения.',
    bySum: 'Цена включает доставку. Порядок: сумма к оплате. Никто не платит за место выше.',
    byTime: 'Цена включает доставку. Порядок: ближайшее получение. Никто не платит за место выше.',
    byDistance:
      'Цена включает доставку. Порядок: расстояние до салона. Никто не платит за место выше.',
  },
  tr: {
    fastest: 'En hızlı',
    pickup: 'salondan teslim al',
    from: 'teslim alma: {when}',
    visit: 'randevunuzda: {when}',
    withCourier: '{price} + kurye {fee}',
    courierTime: 'tarihi satıcı bildirir',
    noTimes: 'Teslim alma saatleri öğrenilemedi.',
    bySum: 'Fiyata teslimat dahildir. Sıralama: ödenecek toplam. Üst sıra için kimse para ödemez.',
    byTime:
      'Fiyata teslimat dahildir. Sıralama: en erken teslim alma. Üst sıra için kimse para ödemez.',
    byDistance:
      'Fiyata teslimat dahildir. Sıralama: salona uzaklık. Üst sıra için kimse para ödemez.',
  },
  sq: {
    fastest: 'Më shpejt',
    pickup: 'merret në sallon',
    from: 'merret nga: {when}',
    visit: 'gjatë vizitës: {when}',
    withCourier: '{price} + korrier {fee}',
    courierTime: 'afatin e jep shitësi',
    noTimes: 'Oraret e marrjes nuk u gjetën.',
    bySum:
      'Çmimi përfshin dërgesën. Renditja: shuma për pagesë. Askush nuk paguan për vend më të lartë.',
    byTime:
      'Çmimi përfshin dërgesën. Renditja: marrja më e afërt. Askush nuk paguan për vend më të lartë.',
    byDistance:
      'Çmimi përfshin dërgesën. Renditja: largësia nga salloni. Askush nuk paguan për vend më të lartë.',
  },
  lt: {
    fastest: 'Greičiausiai',
    pickup: 'atsiimti salone',
    from: 'atsiimti nuo: {when}',
    visit: 'per vizitą: {when}',
    withCourier: '{price} + kurjeris {fee}',
    courierTime: 'terminą nurodo pardavėjas',
    noTimes: 'Nepavyko sužinoti atsiėmimo laiko.',
    bySum: 'Kaina apima pristatymą. Tvarka: mokėtina suma. Niekas nemoka už aukštesnę vietą.',
    byTime:
      'Kaina apima pristatymą. Tvarka: artimiausias atsiėmimas. Niekas nemoka už aukštesnę vietą.',
    byDistance:
      'Kaina apima pristatymą. Tvarka: atstumas iki salono. Niekas nemoka už aukštesnę vietą.',
  },
  de: {
    fastest: 'Am schnellsten',
    pickup: 'Abholung im Salon',
    from: 'Abholung ab: {when}',
    visit: 'beim Termin: {when}',
    withCourier: '{price} + Kurier {fee}',
    courierTime: 'Termin nennt der Verkäufer',
    noTimes: 'Die Abholzeiten konnten nicht ermittelt werden.',
    bySum:
      'Der Preis enthält die Lieferung. Reihenfolge: Gesamtbetrag. Niemand zahlt für einen höheren Platz.',
    byTime:
      'Der Preis enthält die Lieferung. Reihenfolge: früheste Abholung. Niemand zahlt für einen höheren Platz.',
    byDistance:
      'Der Preis enthält die Lieferung. Reihenfolge: Entfernung zum Salon. Niemand zahlt für einen höheren Platz.',
  },
  fr: {
    fastest: 'Le plus rapide',
    pickup: 'retrait au salon',
    from: 'retrait dès : {when}',
    visit: 'lors du rendez-vous : {when}',
    withCourier: '{price} + livreur {fee}',
    courierTime: 'délai indiqué par le vendeur',
    noTimes: 'Impossible de connaître les heures de retrait.',
    bySum:
      'Le prix comprend la livraison. Ordre : total à payer. Personne ne paie pour être mieux placé.',
    byTime:
      'Le prix comprend la livraison. Ordre : retrait le plus proche. Personne ne paie pour être mieux placé.',
    byDistance:
      'Le prix comprend la livraison. Ordre : distance jusqu’au salon. Personne ne paie pour être mieux placé.',
  },
  es: {
    fastest: 'Más rápido',
    pickup: 'recogida en el salón',
    from: 'recogida desde: {when}',
    visit: 'en su cita: {when}',
    withCourier: '{price} + mensajero {fee}',
    courierTime: 'el plazo lo indica el vendedor',
    noTimes: 'No se pudieron consultar las horas de recogida.',
    bySum: 'El precio incluye el envío. Orden: total a pagar. Nadie paga por un puesto más alto.',
    byTime:
      'El precio incluye el envío. Orden: recogida más próxima. Nadie paga por un puesto más alto.',
    byDistance:
      'El precio incluye el envío. Orden: distancia al salón. Nadie paga por un puesto más alto.',
  },
  it: {
    fastest: 'Più veloce',
    pickup: 'ritiro in salone',
    from: 'ritiro dalle: {when}',
    visit: 'all’appuntamento: {when}',
    withCourier: '{price} + corriere {fee}',
    courierTime: 'i tempi li indica il venditore',
    noTimes: 'Impossibile conoscere gli orari di ritiro.',
    bySum:
      'Il prezzo include la consegna. Ordine: totale da pagare. Nessuno paga per un posto più alto.',
    byTime:
      'Il prezzo include la consegna. Ordine: primo ritiro possibile. Nessuno paga per un posto più alto.',
    byDistance:
      'Il prezzo include la consegna. Ordine: distanza dal salone. Nessuno paga per un posto più alto.',
  },
  pt: {
    fastest: 'Mais rápido',
    pickup: 'recolha no salão',
    from: 'recolha a partir de: {when}',
    visit: 'na sua visita: {when}',
    withCourier: '{price} + estafeta {fee}',
    courierTime: 'o prazo é indicado pelo vendedor',
    noTimes: 'Não foi possível obter as horas de recolha.',
    bySum: 'O preço inclui a entrega. Ordem: total a pagar. Ninguém paga por um lugar mais alto.',
    byTime:
      'O preço inclui a entrega. Ordem: recolha mais próxima. Ninguém paga por um lugar mais alto.',
    byDistance:
      'O preço inclui a entrega. Ordem: distância até ao salão. Ninguém paga por um lugar mais alto.',
  },
  lv: {
    fastest: 'Ātrāk',
    pickup: 'saņemt salonā',
    from: 'saņemt no: {when}',
    visit: 'vizītes laikā: {when}',
    withCourier: '{price} + kurjers {fee}',
    courierTime: 'termiņu norāda pārdevējs',
    noTimes: 'Neizdevās noskaidrot saņemšanas laiku.',
    bySum: 'Cena ietver piegādi. Secība: kopējā summa. Neviens nemaksā par augstāku vietu.',
    byTime: 'Cena ietver piegādi. Secība: tuvākā saņemšana. Neviens nemaksā par augstāku vietu.',
    byDistance:
      'Cena ietver piegādi. Secība: attālums līdz salonam. Neviens nemaksā par augstāku vietu.',
  },
  et: {
    fastest: 'Kiireim',
    pickup: 'järeletulemine salongi',
    from: 'järele alates: {when}',
    visit: 'visiidi ajal: {when}',
    withCourier: '{price} + kuller {fee}',
    courierTime: 'aja annab teada müüja',
    noTimes: 'Järeletulemise aegu ei õnnestunud leida.',
    bySum:
      'Hind sisaldab kohaletoimetamist. Järjestus: tasutav summa. Keegi ei maksa kõrgema koha eest.',
    byTime:
      'Hind sisaldab kohaletoimetamist. Järjestus: varaseim järeletulemine. Keegi ei maksa kõrgema koha eest.',
    byDistance:
      'Hind sisaldab kohaletoimetamist. Järjestus: kaugus salongist. Keegi ei maksa kõrgema koha eest.',
  },
  cs: {
    fastest: 'Nejrychleji',
    pickup: 'vyzvednutí v salonu',
    from: 'vyzvednutí od: {when}',
    visit: 'při návštěvě: {when}',
    withCourier: '{price} + kurýr {fee}',
    courierTime: 'termín sdělí prodejce',
    noTimes: 'Nepodařilo se zjistit časy vyzvednutí.',
    bySum: 'Cena zahrnuje doručení. Pořadí: celková částka. Nikdo neplatí za vyšší místo.',
    byTime: 'Cena zahrnuje doručení. Pořadí: nejbližší vyzvednutí. Nikdo neplatí za vyšší místo.',
    byDistance:
      'Cena zahrnuje doručení. Pořadí: vzdálenost k salonu. Nikdo neplatí za vyšší místo.',
  },
  sk: {
    fastest: 'Najrýchlejšie',
    pickup: 'vyzdvihnutie v salóne',
    from: 'vyzdvihnutie od: {when}',
    visit: 'pri návšteve: {when}',
    withCourier: '{price} + kuriér {fee}',
    courierTime: 'termín oznámi predajca',
    noTimes: 'Nepodarilo sa zistiť časy vyzdvihnutia.',
    bySum: 'Cena zahŕňa doručenie. Poradie: celková suma. Nikto neplatí za vyššie miesto.',
    byTime:
      'Cena zahŕňa doručenie. Poradie: najbližšie vyzdvihnutie. Nikto neplatí za vyššie miesto.',
    byDistance:
      'Cena zahŕňa doručenie. Poradie: vzdialenosť k salónu. Nikto neplatí za vyššie miesto.',
  },
  nl: {
    fastest: 'Snelst',
    pickup: 'afhalen in de salon',
    from: 'afhalen vanaf: {when}',
    visit: 'bij je afspraak: {when}',
    withCourier: '{price} + koerier {fee}',
    courierTime: 'de verkoper geeft de termijn',
    noTimes: 'De afhaaltijden konden niet worden opgehaald.',
    bySum:
      'De prijs is inclusief bezorging. Volgorde: totaalbedrag. Niemand betaalt voor een hogere plek.',
    byTime:
      'De prijs is inclusief bezorging. Volgorde: eerste afhaalmoment. Niemand betaalt voor een hogere plek.',
    byDistance:
      'De prijs is inclusief bezorging. Volgorde: afstand tot de salon. Niemand betaalt voor een hogere plek.',
  },
  ro: {
    fastest: 'Cel mai rapid',
    pickup: 'ridicare din salon',
    from: 'ridicare de la: {when}',
    visit: 'la vizită: {when}',
    withCourier: '{price} + curier {fee}',
    courierTime: 'termenul îl anunță vânzătorul',
    noTimes: 'Nu am putut afla orele de ridicare.',
    bySum:
      'Prețul include livrarea. Ordinea: suma de plată. Nimeni nu plătește pentru un loc mai sus.',
    byTime:
      'Prețul include livrarea. Ordinea: cea mai apropiată ridicare. Nimeni nu plătește pentru un loc mai sus.',
    byDistance:
      'Prețul include livrarea. Ordinea: distanța până la salon. Nimeni nu plătește pentru un loc mai sus.',
  },
  bg: {
    fastest: 'Най-бързо',
    pickup: 'вземане от салона',
    from: 'вземане от: {when}',
    visit: 'при посещението: {when}',
    withCourier: '{price} + куриер {fee}',
    courierTime: 'срокът се посочва от продавача',
    noTimes: 'Часовете за вземане не можаха да се заредят.',
    bySum: 'Цената включва доставката. Ред: сума за плащане. Никой не плаща за по-предно място.',
    byTime: 'Цената включва доставката. Ред: най-ранно вземане. Никой не плаща за по-предно място.',
    byDistance:
      'Цената включва доставката. Ред: разстояние до салона. Никой не плаща за по-предно място.',
  },
  hr: {
    fastest: 'Najbrže',
    pickup: 'preuzimanje u salonu',
    from: 'preuzimanje od: {when}',
    visit: 'pri posjetu: {when}',
    withCourier: '{price} + kurir {fee}',
    courierTime: 'rok navodi prodavatelj',
    noTimes: 'Nije moguće saznati vrijeme preuzimanja.',
    bySum:
      'Cijena uključuje dostavu. Redoslijed: ukupno za plaćanje. Nitko ne plaća za više mjesto.',
    byTime:
      'Cijena uključuje dostavu. Redoslijed: najranije preuzimanje. Nitko ne plaća za više mjesto.',
    byDistance:
      'Cijena uključuje dostavu. Redoslijed: udaljenost do salona. Nitko ne plaća za više mjesto.',
  },
  sl: {
    fastest: 'Najhitreje',
    pickup: 'prevzem v salonu',
    from: 'prevzem od: {when}',
    visit: 'ob obisku: {when}',
    withCourier: '{price} + kurir {fee}',
    courierTime: 'rok sporoči prodajalec',
    noTimes: 'Ur prevzema ni bilo mogoče pridobiti.',
    bySum: 'Cena vključuje dostavo. Vrstni red: znesek za plačilo. Nihče ne plača za višje mesto.',
    byTime:
      'Cena vključuje dostavo. Vrstni red: najzgodnejši prevzem. Nihče ne plača za višje mesto.',
    byDistance:
      'Cena vključuje dostavo. Vrstni red: razdalja do salona. Nihče ne plača za višje mesto.',
  },
  da: {
    fastest: 'Hurtigst',
    pickup: 'afhentning i salonen',
    from: 'afhentning fra: {when}',
    visit: 'ved dit besøg: {when}',
    withCourier: '{price} + bud {fee}',
    courierTime: 'sælgeren oplyser tiden',
    noTimes: 'Afhentningstiderne kunne ikke hentes.',
    bySum: 'Prisen er med levering. Rækkefølge: beløb i alt. Ingen betaler for en højere plads.',
    byTime:
      'Prisen er med levering. Rækkefølge: første afhentning. Ingen betaler for en højere plads.',
    byDistance:
      'Prisen er med levering. Rækkefølge: afstand til salonen. Ingen betaler for en højere plads.',
  },
  sv: {
    fastest: 'Snabbast',
    pickup: 'hämtas i salongen',
    from: 'hämtas från: {when}',
    visit: 'vid ditt besök: {when}',
    withCourier: '{price} + bud {fee}',
    courierTime: 'säljaren meddelar tiden',
    noTimes: 'Hämttiderna kunde inte läsas in.',
    bySum: 'Priset är med leverans. Ordning: summa att betala. Ingen betalar för en högre plats.',
    byTime:
      'Priset är med leverans. Ordning: tidigaste hämtning. Ingen betalar för en högre plats.',
    byDistance:
      'Priset är med leverans. Ordning: avstånd till salongen. Ingen betalar för en högre plats.',
  },
  fi: {
    fastest: 'Nopein',
    pickup: 'nouto salongista',
    from: 'nouto alkaen: {when}',
    visit: 'käynnin yhteydessä: {when}',
    withCourier: '{price} + kuriiri {fee}',
    courierTime: 'myyjä ilmoittaa ajan',
    noTimes: 'Noutoaikoja ei saatu haettua.',
    bySum:
      'Hinta sisältää toimituksen. Järjestys: maksettava summa. Kukaan ei maksa paremmasta paikasta.',
    byTime:
      'Hinta sisältää toimituksen. Järjestys: aikaisin nouto. Kukaan ei maksa paremmasta paikasta.',
    byDistance:
      'Hinta sisältää toimituksen. Järjestys: etäisyys salonkiin. Kukaan ei maksa paremmasta paikasta.',
  },
  el: {
    fastest: 'Πιο γρήγορα',
    pickup: 'παραλαβή από το σαλόνι',
    from: 'παραλαβή από: {when}',
    visit: 'στην επίσκεψη: {when}',
    withCourier: '{price} + κούριερ {fee}',
    courierTime: 'τον χρόνο ορίζει ο πωλητής',
    noTimes: 'Δεν βρέθηκαν οι ώρες παραλαβής.',
    bySum:
      'Η τιμή περιλαμβάνει την παράδοση. Σειρά: συνολικό ποσό. Κανείς δεν πληρώνει για ψηλότερη θέση.',
    byTime:
      'Η τιμή περιλαμβάνει την παράδοση. Σειρά: πιο κοντινή παραλαβή. Κανείς δεν πληρώνει για ψηλότερη θέση.',
    byDistance:
      'Η τιμή περιλαμβάνει την παράδοση. Σειρά: απόσταση από το σαλόνι. Κανείς δεν πληρώνει για ψηλότερη θέση.',
  },
  hu: {
    fastest: 'Leggyorsabb',
    pickup: 'átvétel a szalonban',
    from: 'átvétel ettől: {when}',
    visit: 'a látogatáskor: {when}',
    withCourier: '{price} + futár {fee}',
    courierTime: 'az időpontot az eladó közli',
    noTimes: 'Az átvételi idők nem érhetők el.',
    bySum:
      'Az ár tartalmazza a szállítást. Sorrend: fizetendő összeg. Senki sem fizet az előrébb lévő helyért.',
    byTime:
      'Az ár tartalmazza a szállítást. Sorrend: legkorábbi átvétel. Senki sem fizet az előrébb lévő helyért.',
    byDistance:
      'Az ár tartalmazza a szállítást. Sorrend: távolság a szalontól. Senki sem fizet az előrébb lévő helyért.',
  },
} satisfies Record<Locale, Record<string, string>>;
