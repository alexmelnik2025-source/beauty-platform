import type { components } from './schema.js';

export type CheckoutSeller = components['schemas']['CheckoutSeller'];

/** Both clients show the same contract before placing an order. */
export const checkoutCopy = {
  pl: {
    order: 'Zamawiam i płacę przy odbiorze',
    seller: 'Sprzedawca',
    missing: 'Brak pełnych danych sprzedawcy. Poproś o nie salon przed zakupem.',
    returns: 'Zwrot w 14 dni',
    rules:
      'W ciągu 14 dni od odbioru możesz bez podania przyczyny powiadomić sprzedawcę o odstąpieniu od umowy. Masz potem 14 dni na odesłanie towaru. Wyjątek może dotyczyć produktów, których po zdjęciu plomby nie można zwrócić ze względów zdrowotnych lub higienicznych.',
    terms: 'Regulamin Market',
    conditions:
      'Umowę zawierasz ze wskazanym sprzedawcą. VIBNI pośredniczy w zamówieniu. Przy odbiorze płacisz podaną sumę za produkty i dostawę. Zwroty i reklamacje zgłaszaj sprzedawcy.',
    number: 'Nr',
  },
  uk: {
    order: 'Замовляю й оплачую при отриманні',
    seller: 'Продавець',
    missing: 'Дані продавця неповні. Уточніть їх у салоні до покупки.',
    returns: 'Повернення протягом 14 днів',
    rules:
      'Протягом 14 днів після отримання можна без пояснення причин повідомити продавця про відмову від договору. Потім маєте 14 днів, щоб відправити товар назад. Виняток можливий для товарів, які після зняття пломби не можна повернути з міркувань охорони здоров’я чи гігієни.',
    terms: 'Правила Market',
    conditions:
      'Ви укладаєте договір із зазначеним продавцем. VIBNI є посередником. При отриманні ви сплачуєте вказану суму за товари й доставку. З питань повернення та скарг звертайтеся до продавця.',
    number: '№',
  },
  ru: {
    order: 'Заказываю и оплачиваю при получении',
    seller: 'Продавец',
    missing: 'Реквизиты продавца неполные. Уточните их в салоне до покупки.',
    returns: 'Возврат в течение 14 дней',
    rules:
      'В течение 14 дней с получения можно без объяснения причин сообщить продавцу об отказе от договора. Затем у вас есть 14 дней на отправку товара обратно. Исключение возможно для товаров, которые после снятия пломбы нельзя вернуть по гигиеническим соображениям или в целях охраны здоровья.',
    terms: 'Правила Market',
    conditions:
      'Вы заключаете договор с указанным продавцом. VIBNI выступает посредником. При получении вы платите указанную сумму за товары и доставку. По вопросам возврата и с претензиями обращайтесь к продавцу.',
    number: '№',
  },
  en: {
    order: 'Order and pay on receipt',
    seller: 'Seller',
    missing: 'Seller details are incomplete. Ask the salon for them before buying.',
    returns: 'Returns within 14 days',
    rules:
      'You can notify the seller of withdrawal without giving a reason within 14 days of receipt. You then have 14 days to send the goods back. An exception may apply to sealed goods that cannot be returned for health or hygiene reasons once unsealed.',
    terms: 'Market terms',
    conditions:
      'Your contract is with the seller shown. VIBNI acts as an intermediary. You pay the indicated total for products and delivery on receipt. Contact the seller for returns and complaints.',
    number: 'No.',
  },
  tr: {
    order: 'Sipariş veriyorum ve teslim alırken ödüyorum',
    seller: 'Satıcı',
    missing: 'Satıcı bilgileri eksik. Satın almadan önce salondan isteyin.',
    returns: '14 gün içinde iade',
    rules:
      'Teslimden itibaren 14 gün içinde satıcıya gerekçe göstermeden sözleşmeden cayma bildirimi yapabilirsiniz. Ardından ürünü geri göndermek için 14 gününüz vardır. Mührü açıldıktan sonra sağlık veya hijyen nedeniyle iade edilemeyen ürünler istisna olabilir.',
    terms: 'Market koşulları',
    conditions:
      'Sözleşmeyi belirtilen satıcıyla yaparsınız. VIBNI aracıdır. Ürün ve teslimat için gösterilen toplam tutarı teslim alırken ödersiniz. İade ve şikâyetler için satıcıya başvurun.',
    number: 'No.',
  },
  sq: {
    order: 'Porosis dhe paguaj kur e marr',
    seller: 'Shitësi',
    missing: 'Të dhënat e shitësit janë të paplota. Kërkoji në sallon para blerjes.',
    returns: 'Kthimi brenda 14 ditëve',
    rules:
      'Brenda 14 ditëve nga marrja mund ta njoftosh shitësin për tërheqjen nga kontrata pa dhënë arsye. Pastaj ke 14 ditë për ta dërguar mallin mbrapsht. Mund të përjashtohen produktet që pas heqjes së vulës nuk mund të kthehen për arsye shëndeti ose higjiene.',
    terms: 'Kushtet e Market',
    conditions:
      'Kontratën e lidh me shitësin e treguar. VIBNI është ndërmjetës. Kur merr porosinë, paguan shumën e treguar për produktet dhe dërgesën. Për kthime dhe ankesa kontakto shitësin.',
    number: 'Nr.',
  },
  lt: {
    order: 'Užsakau ir sumoku atsiimdamas',
    seller: 'Pardavėjas',
    missing: 'Trūksta pardavėjo duomenų. Prieš pirkdami jų paprašykite salono.',
    returns: 'Grąžinimas per 14 dienų',
    rules:
      'Per 14 dienų nuo gavimo galite pranešti pardavėjui, kad atsisakote sutarties nenurodydami priežasties. Tada turite 14 dienų prekei išsiųsti atgal. Išimtis gali būti taikoma prekėms, kurių pažeidus plombą negalima grąžinti dėl sveikatos ar higienos.',
    terms: 'Market taisyklės',
    conditions:
      'Sutartį sudarote su nurodytu pardavėju. VIBNI yra tarpininkas. Atsiimdami mokate nurodytą sumą už prekes ir pristatymą. Dėl grąžinimo ir skundų kreipkitės į pardavėją.',
    number: 'Nr.',
  },
  de: {
    order: 'Bestellen und bei Erhalt bezahlen',
    seller: 'Verkäufer',
    missing: 'Die Verkäuferdaten sind unvollständig. Bitte vor dem Kauf im Salon nachfragen.',
    returns: 'Rückgabe innerhalb von 14 Tagen',
    rules:
      'Sie können dem Verkäufer innerhalb von 14 Tagen ab Erhalt ohne Angabe von Gründen den Widerruf erklären. Danach haben Sie 14 Tage für die Rücksendung. Ausgenommen sein können versiegelte Waren, die nach Entfernung des Siegels aus Gesundheits- oder Hygienegründen nicht zur Rückgabe geeignet sind.',
    terms: 'Market-Bedingungen',
    conditions:
      'Ihr Vertragspartner ist der angegebene Verkäufer. VIBNI vermittelt die Bestellung. Bei Erhalt zahlen Sie den angezeigten Gesamtbetrag für Waren und Lieferung. Wenden Sie sich für Rückgaben und Reklamationen an den Verkäufer.',
    number: 'Nr.',
  },
  fr: {
    order: 'Je commande et je paie à réception',
    seller: 'Vendeur',
    missing: 'Coordonnées du vendeur incomplètes. Demandez-les au salon avant l’achat.',
    returns: 'Retour sous 14 jours',
    rules:
      'Vous avez 14 jours après réception pour informer le vendeur de votre rétractation sans motif, puis 14 jours pour renvoyer les produits. Une exception peut concerner les produits scellés qui ne peuvent être retournés après ouverture du sceau pour des raisons de santé ou d’hygiène.',
    terms: 'Conditions de Market',
    conditions:
      'Vous concluez le contrat avec le vendeur indiqué. VIBNI agit comme intermédiaire. Vous payez le total affiché pour les produits et la livraison à réception. Adressez vos demandes de retour et réclamations au vendeur.',
    number: 'Nº',
  },
  es: {
    order: 'Hago el pedido y pago al recibirlo',
    seller: 'Vendedor',
    missing: 'Faltan datos del vendedor. Pídelos al salón antes de comprar.',
    returns: 'Devolución en 14 días',
    rules:
      'Tienes 14 días desde la recepción para comunicar al vendedor que desistes sin dar motivos y otros 14 para enviar los productos de vuelta. Pueden quedar exceptuados los productos precintados que por salud o higiene no se puedan devolver una vez retirado el precinto.',
    terms: 'Condiciones de Market',
    conditions:
      'El contrato se celebra con el vendedor indicado. VIBNI actúa como intermediario. Pagas el total indicado por los productos y el envío al recibirlos. Dirige las devoluciones y reclamaciones al vendedor.',
    number: 'N.º',
  },
  it: {
    order: 'Ordino e pago al ritiro o alla consegna',
    seller: 'Venditore',
    missing: 'Dati del venditore incompleti. Richiedili al salone prima dell’acquisto.',
    returns: 'Reso entro 14 giorni',
    rules:
      'Entro 14 giorni dal ricevimento puoi comunicare al venditore il recesso senza indicare il motivo. Hai poi 14 giorni per rispedire i prodotti. Possono fare eccezione i beni sigillati che per motivi di salute o igiene non si possono restituire dopo la rimozione del sigillo.',
    terms: 'Condizioni di Market',
    conditions:
      'Il contratto è con il venditore indicato. VIBNI agisce da intermediario. Al ricevimento paghi il totale indicato per prodotti e consegna. Per resi e reclami rivolgiti al venditore.',
    number: 'N.',
  },
  pt: {
    order: 'Encomendo e pago ao receber',
    seller: 'Vendedor',
    missing: 'Os dados do vendedor estão incompletos. Peça-os ao salão antes da compra.',
    returns: 'Devolução em 14 dias',
    rules:
      'Tem 14 dias após a receção para comunicar ao vendedor a desistência sem indicar o motivo. Depois tem 14 dias para enviar os produtos de volta. Podem ser excluídos os produtos selados que não possam ser devolvidos por razões de saúde ou higiene depois de retirado o selo.',
    terms: 'Condições do Market',
    conditions:
      'O contrato é celebrado com o vendedor indicado. A VIBNI é intermediária. Ao receber, paga o total indicado pelos produtos e pela entrega. Contacte o vendedor para devoluções e reclamações.',
    number: 'N.º',
  },
  lv: {
    order: 'Pasūtu un maksāju saņemot',
    seller: 'Pārdevējs',
    missing: 'Pārdevēja dati ir nepilnīgi. Pirms pirkuma lūdziet tos salonam.',
    returns: 'Atgriešana 14 dienās',
    rules:
      '14 dienu laikā pēc saņemšanas varat paziņot pārdevējam par atteikšanos no līguma, nenorādot iemeslu. Pēc tam jums ir 14 dienas preces nosūtīšanai atpakaļ. Izņēmums var attiekties uz precēm, kuras pēc plombas noņemšanas nevar atgriezt veselības vai higiēnas apsvērumu dēļ.',
    terms: 'Market noteikumi',
    conditions:
      'Līgumu slēdzat ar norādīto pārdevēju. VIBNI ir starpnieks. Saņemot maksājat norādīto kopsummu par precēm un piegādi. Par atgriešanu un sūdzībām sazinieties ar pārdevēju.',
    number: 'Nr.',
  },
  et: {
    order: 'Tellin ja maksan kättesaamisel',
    seller: 'Müüja',
    missing: 'Müüja andmed on puudulikud. Küsige neid enne ostmist salongist.',
    returns: 'Tagastamine 14 päeva jooksul',
    rules:
      '14 päeva jooksul alates kättesaamisest võite müüjale teatada lepingust taganemisest põhjust esitamata. Seejärel on teil kauba tagasisaatmiseks 14 päeva. Erand võib kehtida kaubale, mida pärast pitseri eemaldamist ei saa tervise või hügieeni tõttu tagastada.',
    terms: 'Marketi tingimused',
    conditions:
      'Lepingu sõlmite näidatud müüjaga. VIBNI on vahendaja. Kättesaamisel maksate näidatud kogusumma toodete ja tarne eest. Tagastuste ja kaebustega pöörduge müüja poole.',
    number: 'Nr',
  },
  cs: {
    order: 'Objednávám a platím při převzetí',
    seller: 'Prodejce',
    missing: 'Údaje prodejce nejsou úplné. Před nákupem si je vyžádejte v salonu.',
    returns: 'Vrácení do 14 dnů',
    rules:
      'Do 14 dnů od převzetí můžete prodejci oznámit odstoupení od smlouvy bez udání důvodu. Poté máte 14 dnů na odeslání zboží zpět. Výjimka se může týkat zboží, které po porušení pečeti nelze vrátit ze zdravotních nebo hygienických důvodů.',
    terms: 'Podmínky Market',
    conditions:
      'Smlouvu uzavíráte s uvedeným prodejcem. VIBNI je zprostředkovatel. Při převzetí platíte uvedenou celkovou částku za zboží a dopravu. Vrácení a reklamace řešte s prodejcem.',
    number: 'Č.',
  },
  sk: {
    order: 'Objednávam a platím pri prevzatí',
    seller: 'Predajca',
    missing: 'Údaje predajcu sú neúplné. Pred nákupom si ich vyžiadajte v salóne.',
    returns: 'Vrátenie do 14 dní',
    rules:
      'Do 14 dní od prevzatia môžete predajcovi oznámiť odstúpenie od zmluvy bez udania dôvodu. Potom máte 14 dní na odoslanie tovaru späť. Výnimka sa môže týkať tovaru, ktorý po porušení pečate nemožno vrátiť zo zdravotných alebo hygienických dôvodov.',
    terms: 'Podmienky Market',
    conditions:
      'Zmluvu uzatvárate s uvedeným predajcom. VIBNI je sprostredkovateľ. Pri prevzatí platíte uvedenú sumu za tovar a dopravu. Vrátenie a reklamácie riešte s predajcom.',
    number: 'Č.',
  },
  nl: {
    order: 'Ik bestel en betaal bij ontvangst',
    seller: 'Verkoper',
    missing: 'De gegevens van de verkoper zijn onvolledig. Vraag ze voor aankoop aan de salon.',
    returns: 'Retour binnen 14 dagen',
    rules:
      'U kunt de verkoper binnen 14 dagen na ontvangst zonder opgave van reden laten weten dat u de overeenkomst herroept. Daarna hebt u 14 dagen om de producten terug te sturen. Een uitzondering kan gelden voor verzegelde producten die na verbreking van de verzegeling om gezondheids- of hygiëneredenen niet kunnen worden geretourneerd.',
    terms: 'Voorwaarden van Market',
    conditions:
      'U sluit de overeenkomst met de vermelde verkoper. VIBNI is tussenpersoon. Bij ontvangst betaalt u het getoonde totaal voor producten en bezorging. Neem voor retouren en klachten contact op met de verkoper.',
    number: 'Nr.',
  },
  ro: {
    order: 'Comand și plătesc la primire',
    seller: 'Vânzător',
    missing: 'Datele vânzătorului sunt incomplete. Cereți-le salonului înainte de cumpărare.',
    returns: 'Retur în 14 zile',
    rules:
      'În 14 zile de la primire puteți anunța vânzătorul că vă retrageți din contract fără motiv. Aveți apoi 14 zile pentru a trimite produsele înapoi. Pot fi exceptate produsele sigilate care nu pot fi returnate din motive de sănătate sau igienă după desigilare.',
    terms: 'Condițiile Market',
    conditions:
      'Încheiați contractul cu vânzătorul indicat. VIBNI este intermediar. La primire plătiți suma afișată pentru produse și livrare. Pentru retururi și reclamații contactați vânzătorul.',
    number: 'Nr.',
  },
  bg: {
    order: 'Поръчвам и плащам при получаване',
    seller: 'Продавач',
    missing: 'Данните на продавача са непълни. Поискайте ги от салона преди покупката.',
    returns: 'Връщане до 14 дни',
    rules:
      'До 14 дни от получаването можете да уведомите продавача за отказ от договора без причина. След това имате 14 дни да изпратите стоката обратно. Възможно е изключение за запечатани стоки, които след разпечатване не могат да бъдат върнати по здравни или хигиенни причини.',
    terms: 'Условия на Market',
    conditions:
      'Сключвате договор с посочения продавач. VIBNI е посредник. При получаване плащате посочената обща сума за стоките и доставката. За връщане и рекламации се обърнете към продавача.',
    number: '№',
  },
  hr: {
    order: 'Naručujem i plaćam pri preuzimanju',
    seller: 'Prodavatelj',
    missing: 'Podaci prodavatelja nisu potpuni. Zatražite ih od salona prije kupnje.',
    returns: 'Povrat u roku od 14 dana',
    rules:
      'U roku od 14 dana od primitka možete obavijestiti prodavatelja o raskidu ugovora bez navođenja razloga. Zatim imate 14 dana za slanje robe natrag. Iznimka se može odnositi na robu koju nakon uklanjanja pečata nije moguće vratiti iz zdravstvenih ili higijenskih razloga.',
    terms: 'Uvjeti za Market',
    conditions:
      'Ugovor sklapate s navedenim prodavateljem. VIBNI je posrednik. Pri preuzimanju plaćate prikazani ukupni iznos za proizvode i dostavu. Za povrate i prigovore obratite se prodavatelju.',
    number: 'Br.',
  },
  sl: {
    order: 'Naročam in plačam ob prevzemu',
    seller: 'Prodajalec',
    missing: 'Podatki prodajalca so nepopolni. Pred nakupom jih zahtevajte v salonu.',
    returns: 'Vračilo v 14 dneh',
    rules:
      'V 14 dneh po prejemu lahko prodajalca brez navedbe razloga obvestite o odstopu od pogodbe. Nato imate 14 dni za pošiljanje blaga nazaj. Izjema lahko velja za zapečateno blago, ki ga po odstranitvi pečata iz zdravstvenih ali higienskih razlogov ni mogoče vrniti.',
    terms: 'Pogoji Market',
    conditions:
      'Pogodbo sklenete z navedenim prodajalcem. VIBNI je posrednik. Ob prevzemu plačate prikazani skupni znesek za izdelke in dostavo. Za vračila in reklamacije se obrnite na prodajalca.',
    number: 'Št.',
  },
  da: {
    order: 'Bestil og betal ved modtagelse',
    seller: 'Sælger',
    missing: 'Sælgeroplysningerne er ufuldstændige. Spørg salonen inden købet.',
    returns: 'Retur inden for 14 dage',
    rules:
      'Du kan meddele sælgeren, at du fortryder købet, inden for 14 dage efter modtagelsen uden at angive en grund. Du har derefter 14 dage til at sende varerne retur. Der kan være undtagelser for forseglede varer, der af sundheds- eller hygiejnegrunde ikke kan returneres, når forseglingen er brudt.',
    terms: 'Vilkår for Market',
    conditions:
      'Du indgår aftalen med den viste sælger. VIBNI er formidler. Du betaler det viste samlede beløb for varer og levering ved modtagelsen. Kontakt sælgeren ved retur og reklamation.',
    number: 'Nr.',
  },
  sv: {
    order: 'Beställ och betala vid mottagandet',
    seller: 'Säljare',
    missing: 'Säljarens uppgifter är ofullständiga. Be salongen om dem före köpet.',
    returns: 'Retur inom 14 dagar',
    rules:
      'Du kan meddela säljaren att du ångrar köpet utan att ange skäl inom 14 dagar från mottagandet. Sedan har du 14 dagar på dig att skicka tillbaka varorna. Undantag kan gälla för förseglade varor som av hälso- eller hygienskäl inte kan returneras när förseglingen har brutits.',
    terms: 'Villkor för Market',
    conditions:
      'Du ingår avtal med den angivna säljaren. VIBNI är förmedlare. Du betalar det angivna totalbeloppet för varor och leverans vid mottagandet. Kontakta säljaren vid retur och reklamation.',
    number: 'Nr',
  },
  fi: {
    order: 'Tilaan ja maksan vastaanottaessani',
    seller: 'Myyjä',
    missing: 'Myyjän tiedot ovat puutteelliset. Pyydä ne liikkeestä ennen ostoa.',
    returns: 'Palautus 14 päivän kuluessa',
    rules:
      'Voit ilmoittaa myyjälle peruuttamisesta syytä kertomatta 14 päivän kuluessa vastaanottamisesta. Sen jälkeen sinulla on 14 päivää aikaa lähettää tuotteet takaisin. Poikkeus voi koskea sinetöityjä tuotteita, joita ei sinetin avaamisen jälkeen voi palauttaa terveys- tai hygieniasyistä.',
    terms: 'Marketin ehdot',
    conditions:
      'Teet sopimuksen ilmoitetun myyjän kanssa. VIBNI toimii välittäjänä. Maksat tuotteiden ja toimituksen ilmoitetun yhteishinnan vastaanottaessasi tuotteet. Ota palautuksissa ja reklamaatioissa yhteyttä myyjään.',
    number: 'Nro',
  },
  el: {
    order: 'Παραγγέλνω και πληρώνω κατά την παραλαβή',
    seller: 'Πωλητής',
    missing: 'Ελλιπή στοιχεία πωλητή. Ζητήστε τα από το σαλόνι πριν από την αγορά.',
    returns: 'Επιστροφή εντός 14 ημερών',
    rules:
      'Εντός 14 ημερών από την παραλαβή μπορείτε να ενημερώσετε τον πωλητή ότι υπαναχωρείτε χωρίς αιτιολογία. Έχετε έπειτα 14 ημέρες για να στείλετε τα προϊόντα πίσω. Μπορεί να εξαιρούνται σφραγισμένα προϊόντα που δεν επιστρέφονται μετά την αποσφράγιση για λόγους υγείας ή υγιεινής.',
    terms: 'Όροι Market',
    conditions:
      'Συνάπτετε σύμβαση με τον αναγραφόμενο πωλητή. Η VIBNI είναι μεσάζων. Κατά την παραλαβή πληρώνετε το συνολικό ποσό που εμφανίζεται για τα προϊόντα και την παράδοση. Για επιστροφές και παράπονα απευθυνθείτε στον πωλητή.',
    number: 'Αρ.',
  },
  hu: {
    order: 'Megrendelem és átvételkor fizetek',
    seller: 'Eladó',
    missing: 'Az eladó adatai hiányosak. Vásárlás előtt kérje el őket a szalontól.',
    returns: 'Visszaküldés 14 napon belül',
    rules:
      'Az átvételtől számított 14 napon belül indoklás nélkül jelezheti az eladónak, hogy eláll a szerződéstől. Ezután 14 napja van az áru visszaküldésére. Kivételt jelenthetnek az olyan zárt termékek, amelyek a lezárás felbontása után egészségügyi vagy higiéniai okból nem küldhetők vissza.',
    terms: 'A Market feltételei',
    conditions:
      'A szerződést a feltüntetett eladóval köti. A VIBNI közvetítő. Átvételkor a termékek és a szállítás feltüntetett végösszegét fizeti. Visszaküldés és panasz esetén forduljon az eladóhoz.',
    number: 'Sz.',
  },
};

/** Several sellers can trade at one pickup point. Keep the product names in that case. */
export function checkoutSellers(items: { name: string; checkoutSeller?: CheckoutSeller }[]) {
  const groups = new Map<string, { seller?: CheckoutSeller; products: string[] }>();
  for (const { name, checkoutSeller: seller } of items) {
    const key = seller
      ? JSON.stringify([
          seller.registrationCountry,
          seller.registrationNumber,
          seller.legalName,
          seller.legalAddress,
        ])
      : '';
    const group = groups.get(key) ?? { seller, products: [] as string[] };
    group.products.push(name);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, { seller, products }]) => ({
    key,
    seller,
    products: groups.size > 1 ? products.join(', ') : undefined,
  }));
}
