import { speakAmerican } from './americanWords';
import { clockText, dayAndMonth, twelveHours } from './american';
import { ApiError, type GiftVoucherOrder, type GiftVoucherSettings, type Locale } from './api';
import { formatPrice } from './day';
import { fill, type Dictionary } from './i18n';
import { parseTip } from './tip';
import { uncertainVoucherWrite, voucherErrorText } from './vouchers';

/** Gift vouchers ordered in the client app and paid for at the salon (owner 27.12.2026). */
export const orderWords = {
  pl: {
    search: 'Numer zamówienia, kod lub imię',
    waiting: 'Karty podarunkowe czekają na zapłatę · {n}',
    item: 'Karta podarunkowa',
    today: 'dziś',
    yesterday: 'wczoraj',
    self: 'dla siebie',
    gift: 'na prezent',
    take: 'Przyjmij zapłatę',
    ordersFailed: 'Nie wczytano zamówionych kart podarunkowych.',
    list: 'Karty podarunkowe',
    payTitle: 'Zapłata za kartę podarunkową',
    method: 'Czym zapłacił',
    chooseMethod: 'Wybierz, czym zapłacił klient.',
    payNote: 'Weź {amount} przez terminal albo kasę, jak zwykle. Potem naciśnij przycisk.',
    paid: 'Zapłacono · {amount}',
    done: 'Zapłacono {amount}. Klient {name} ma już kartę podarunkową w aplikacji.',
    notConfirmed: 'Brak potwierdzenia. Naciśnij jeszcze raz — zapłata nie zapisze się dwa razy.',
    saleNotConfirmed:
      'Brak potwierdzenia. Naciśnij jeszcze raz — karta podarunkowa nie sprzeda się dwa razy.',
    alreadyPaid: 'Ta karta podarunkowa jest już opłacona.',
    wasCancelled: 'Klient anulował to zamówienie. Nie bierz pieniędzy.',
    wasExpired: 'To zamówienie wygasło. Klient może zamówić kartę podarunkową jeszcze raz.',
    sellInApp: 'Sprzedawaj karty podarunkowe w aplikacji',
    sellInAppHint:
      'Klient zamawia kartę podarunkową w swojej aplikacji i płaci w salonie. Działa ona dopiero po zapłacie.',
    amounts: 'Kwoty',
    amountsField: 'Kwoty na przyciskach (1–4, po przecinku)',
    min: 'Najmniejsza własna kwota',
    max: 'Największa własna kwota',
    amountsWrong: 'Wpisz od 1 do 4 różnych pełnych kwot, np. 100, 200, 300.',
    limitsWrong: 'Wpisz pełną kwotę. Największa nie może być mniejsza niż najmniejsza.',
    newOrder: 'Nowa karta podarunkowa',
    newOrderBody: '{name}, {amount}, czeka na zapłatę',
    client: 'Klient',
  },
  en: {
    search: 'Order number, code or name',
    waiting: 'Vouchers waiting for payment · {n}',
    item: 'Gift voucher',
    today: 'today',
    yesterday: 'yesterday',
    self: 'for themselves',
    gift: 'as a gift',
    take: 'Take payment',
    ordersFailed: 'Ordered vouchers did not load.',
    list: 'Vouchers',
    payTitle: 'Voucher payment',
    method: 'How they paid',
    chooseMethod: 'Choose how the client paid.',
    payNote: 'Take {amount} by terminal or cash as usual. Then press the button.',
    paid: 'Paid · {amount}',
    done: '{amount} paid. {name} already has the voucher in the app.',
    notConfirmed: 'Not confirmed. Press again — the payment will not be recorded twice.',
    saleNotConfirmed: 'Not confirmed. Press again — the voucher will not be sold twice.',
    alreadyPaid: 'This voucher is already paid.',
    wasCancelled: 'The client cancelled this order. Do not take the money.',
    wasExpired: 'This order has expired. The client can order a voucher again.',
    sellInApp: 'Sell gift vouchers in the app',
    sellInAppHint:
      'The client orders a voucher in their app and pays at the salon. The voucher works only once paid.',
    amounts: 'Amounts',
    amountsField: 'Amounts on the buttons (1–4, separated by commas)',
    min: 'Smallest own amount',
    max: 'Largest own amount',
    amountsWrong: 'Enter 1 to 4 different whole amounts, e.g. 100, 200, 300.',
    limitsWrong: 'Enter a whole amount. The largest cannot be below the smallest.',
    newOrder: 'New voucher',
    newOrderBody: '{name}, {amount}, waiting for payment',
    client: 'Client',
  },
  uk: {
    search: 'Номер замовлення, код або ім’я',
    waiting: 'Сертифікати чекають оплати · {n}',
    item: 'Сертифікат',
    today: 'сьогодні',
    yesterday: 'вчора',
    self: 'собі',
    gift: 'у подарунок',
    take: 'Прийняти оплату',
    ordersFailed: 'Замовлені сертифікати не завантажилися.',
    list: 'Сертифікати',
    payTitle: 'Оплата сертифіката',
    method: 'Чим заплатив',
    chooseMethod: 'Виберіть, чим заплатив клієнт.',
    payNote: 'Візьміть {amount} через термінал або касу, як зазвичай. Потім натисніть кнопку.',
    paid: 'Оплачено · {amount}',
    done: 'Оплачено {amount}. {name} вже має сертифікат у застосунку.',
    notConfirmed: 'Немає підтвердження. Натисніть ще раз — двічі оплата не запишеться.',
    saleNotConfirmed: 'Немає підтвердження. Натисніть ще раз — двічі сертифікат не продасться.',
    alreadyPaid: 'Цей сертифікат уже оплачено.',
    wasCancelled: 'Клієнт скасував це замовлення. Не беріть гроші.',
    wasExpired: 'Термін замовлення минув. Клієнт може замовити сертифікат ще раз.',
    sellInApp: 'Продавати подарункові сертифікати в застосунку',
    sellInAppHint:
      'Клієнт замовляє сертифікат у своєму застосунку й платить у салоні. Діє він лише після оплати.',
    amounts: 'Суми',
    amountsField: 'Суми на кнопках (1–4, через кому)',
    min: 'Найменша своя сума',
    max: 'Найбільша своя сума',
    amountsWrong: 'Введіть від 1 до 4 різних цілих сум, наприклад 100, 200, 300.',
    limitsWrong: 'Введіть цілу суму. Найбільша не може бути меншою за найменшу.',
    newOrder: 'Новий сертифікат',
    newOrderBody: '{name}, {amount}, чекає оплати',
    client: 'Клієнт',
  },
  ru: {
    search: 'Номер заказа, код или имя',
    waiting: 'Сертификаты ждут оплаты · {n}',
    item: 'Сертификат',
    today: 'сегодня',
    yesterday: 'вчера',
    self: 'себе',
    gift: 'в подарок',
    take: 'Принять оплату',
    ordersFailed: 'Заказанные сертификаты не загрузились.',
    list: 'Сертификаты',
    payTitle: 'Оплата сертификата',
    method: 'Чем заплатил',
    chooseMethod: 'Выберите, чем заплатил клиент.',
    payNote: 'Возьмите {amount} через терминал или кассу, как обычно. Потом нажмите кнопку.',
    paid: 'Оплачено · {amount}',
    done: 'Оплачено {amount}. {name} уже видит сертификат в приложении.',
    notConfirmed: 'Нет подтверждения. Нажмите ещё раз — дважды оплата не запишется.',
    saleNotConfirmed: 'Нет подтверждения. Нажмите ещё раз — дважды сертификат не продастся.',
    alreadyPaid: 'Этот сертификат уже оплачен.',
    wasCancelled: 'Клиент отменил этот заказ. Не берите деньги.',
    wasExpired: 'Срок заказа истёк. Клиент может заказать сертификат ещё раз.',
    sellInApp: 'Продавать подарочные сертификаты в приложении',
    sellInAppHint:
      'Клиент заказывает сертификат в своём приложении и платит в салоне. Действует он только после оплаты.',
    amounts: 'Суммы',
    amountsField: 'Суммы на кнопках (1–4, через запятую)',
    min: 'Наименьшая своя сумма',
    max: 'Наибольшая своя сумма',
    amountsWrong: 'Введите от 1 до 4 разных целых сумм, например 100, 200, 300.',
    limitsWrong: 'Введите целую сумму. Наибольшая не может быть меньше наименьшей.',
    newOrder: 'Новый сертификат',
    newOrderBody: '{name}, {amount}, ждёт оплаты',
    client: 'Клиент',
  },
  lt: {
    search: 'Užsakymo numeris, kodas arba vardas',
    waiting: 'Dovanų kortelės laukia apmokėjimo · {n}',
    item: 'Dovanų kortelė',
    today: 'šiandien',
    yesterday: 'vakar',
    self: 'sau',
    gift: 'dovanai',
    take: 'Priimti mokėjimą',
    ordersFailed: 'Nepavyko įkelti užsakytų dovanų kortelių.',
    list: 'Dovanų kortelės',
    payTitle: 'Mokėjimas už dovanų kortelę',
    method: 'Kuo sumokėjo',
    chooseMethod: 'Pasirinkite, kuo sumokėjo klientas.',
    payNote: 'Priimkite {amount} terminalu arba kasoje, kaip įprasta. Tada paspauskite mygtuką.',
    paid: 'Sumokėta · {amount}',
    done: 'Sumokėta {amount}. Klientas {name} jau turi dovanų kortelę programėlėje.',
    notConfirmed: 'Nėra patvirtinimo. Paspauskite dar kartą – mokėjimas neįsirašys du kartus.',
    saleNotConfirmed:
      'Nėra patvirtinimo. Paspauskite dar kartą – dovanų kortelė nebus parduota du kartus.',
    alreadyPaid: 'Ši dovanų kortelė jau apmokėta.',
    wasCancelled: 'Klientas atšaukė šį užsakymą. Neimkite pinigų.',
    wasExpired: 'Užsakymas nebegalioja. Klientas gali užsakyti dovanų kortelę dar kartą.',
    sellInApp: 'Parduoti dovanų korteles programėlėje',
    sellInAppHint:
      'Klientas užsako dovanų kortelę savo programėlėje ir sumoka salone. Ji pradeda galioti tik po apmokėjimo.',
    amounts: 'Sumos',
    amountsField: 'Sumos ant mygtukų (1–4, per kablelį)',
    min: 'Mažiausia sava suma',
    max: 'Didžiausia sava suma',
    amountsWrong: 'Įveskite nuo 1 iki 4 skirtingų sveikų sumų, pvz., 100, 200, 300.',
    limitsWrong: 'Įveskite sveiką sumą. Didžiausia negali būti mažesnė už mažiausią.',
    newOrder: 'Nauja dovanų kortelė',
    newOrderBody: '{name}, {amount}, laukia apmokėjimo',
    client: 'Klientas',
  },
  de: {
    search: 'Bestellnummer, Code oder Name',
    waiting: 'Geschenkkarten warten auf Zahlung · {n}',
    item: 'Geschenkkarte',
    today: 'heute',
    yesterday: 'gestern',
    self: 'für sich selbst',
    gift: 'als Geschenk',
    take: 'Zahlung annehmen',
    ordersFailed: 'Bestellte Geschenkkarten wurden nicht geladen.',
    list: 'Geschenkkarten',
    payTitle: 'Zahlung der Geschenkkarte',
    method: 'Zahlungsart',
    chooseMethod: 'Wählen Sie, wie der Kunde bezahlt hat.',
    payNote:
      'Nehmen Sie {amount} wie gewohnt per Terminal oder Kasse entgegen. Tippen Sie danach auf die Schaltfläche.',
    paid: 'Bezahlt · {amount}',
    done: '{amount} bezahlt. {name} hat die Geschenkkarte bereits in der App.',
    notConfirmed:
      'Keine Bestätigung. Tippen Sie erneut – die Zahlung wird nicht doppelt gespeichert.',
    saleNotConfirmed:
      'Keine Bestätigung. Tippen Sie erneut – die Geschenkkarte wird nicht doppelt verkauft.',
    alreadyPaid: 'Diese Geschenkkarte ist bereits bezahlt.',
    wasCancelled: 'Der Kunde hat diese Bestellung storniert. Nehmen Sie kein Geld an.',
    wasExpired:
      'Diese Bestellung ist abgelaufen. Der Kunde kann die Geschenkkarte erneut bestellen.',
    sellInApp: 'Geschenkkarten in der App verkaufen',
    sellInAppHint:
      'Der Kunde bestellt die Geschenkkarte in seiner App und zahlt im Salon. Sie gilt erst nach der Zahlung.',
    amounts: 'Beträge',
    amountsField: 'Beträge auf den Schaltflächen (1–4, durch Komma getrennt)',
    min: 'Kleinster eigener Betrag',
    max: 'Größter eigener Betrag',
    amountsWrong: 'Geben Sie 1 bis 4 verschiedene ganze Beträge ein, z. B. 100, 200, 300.',
    limitsWrong:
      'Geben Sie einen ganzen Betrag ein. Der größte darf nicht kleiner als der kleinste sein.',
    newOrder: 'Neue Geschenkkarte',
    newOrderBody: '{name}, {amount}, wartet auf Zahlung',
    client: 'Kunde',
  },
  fr: {
    search: 'Numéro de commande, code ou prénom',
    waiting: 'Cartes cadeaux en attente de paiement · {n}',
    item: 'Carte cadeau',
    today: 'aujourd’hui',
    yesterday: 'hier',
    self: 'pour soi',
    gift: 'pour offrir',
    take: 'Encaisser',
    ordersFailed: 'Les cartes cadeaux commandées n’ont pas été chargées.',
    list: 'Cartes cadeaux',
    payTitle: 'Paiement de la carte cadeau',
    method: 'Mode de paiement',
    chooseMethod: 'Choisissez comment le client a payé.',
    payNote:
      'Encaissez {amount} par terminal ou en caisse, comme d’habitude. Appuyez ensuite sur le bouton.',
    paid: 'Payé · {amount}',
    done: '{amount} payés. {name} a déjà la carte cadeau dans l’application.',
    notConfirmed:
      'Pas de confirmation. Appuyez à nouveau – le paiement ne sera pas enregistré deux fois.',
    saleNotConfirmed:
      'Pas de confirmation. Appuyez à nouveau – la carte cadeau ne sera pas vendue deux fois.',
    alreadyPaid: 'Cette carte cadeau est déjà payée.',
    wasCancelled: 'Le client a annulé cette commande. N’encaissez pas.',
    wasExpired: 'Cette commande a expiré. Le client peut commander une nouvelle carte cadeau.',
    sellInApp: 'Vendre des cartes cadeaux dans l’application',
    sellInAppHint:
      'Le client commande la carte cadeau dans son application et paie au salon. Elle n’est active qu’après le paiement.',
    amounts: 'Montants',
    amountsField: 'Montants des boutons (1–4, séparés par des virgules)',
    min: 'Montant libre minimum',
    max: 'Montant libre maximum',
    amountsWrong: 'Saisissez de 1 à 4 montants entiers différents, par ex. 100, 200, 300.',
    limitsWrong: 'Saisissez un montant entier. Le maximum ne peut pas être inférieur au minimum.',
    newOrder: 'Nouvelle carte cadeau',
    newOrderBody: '{name}, {amount}, en attente de paiement',
    client: 'Client',
  },
  es: {
    search: 'Número de pedido, código o nombre',
    waiting: 'Tarjetas regalo pendientes de pago · {n}',
    item: 'Tarjeta regalo',
    today: 'hoy',
    yesterday: 'ayer',
    self: 'para sí',
    gift: 'para regalar',
    take: 'Cobrar',
    ordersFailed: 'No se cargaron las tarjetas regalo pedidas.',
    list: 'Tarjetas regalo',
    payTitle: 'Pago de la tarjeta regalo',
    method: 'Cómo pagó',
    chooseMethod: 'Elija cómo pagó el cliente.',
    payNote: 'Cobre {amount} con el terminal o en caja, como siempre. Después pulse el botón.',
    paid: 'Pagado · {amount}',
    done: 'Pagado {amount}. {name} ya tiene la tarjeta regalo en la aplicación.',
    notConfirmed: 'Sin confirmación. Pulse otra vez: el pago no se guardará dos veces.',
    saleNotConfirmed:
      'Sin confirmación. Pulse otra vez: la tarjeta regalo no se venderá dos veces.',
    alreadyPaid: 'Esta tarjeta regalo ya está pagada.',
    wasCancelled: 'El cliente canceló este pedido. No cobre.',
    wasExpired: 'Este pedido ha caducado. El cliente puede pedir la tarjeta regalo de nuevo.',
    sellInApp: 'Vender tarjetas regalo en la aplicación',
    sellInAppHint:
      'El cliente pide la tarjeta regalo en su aplicación y paga en el salón. Solo funciona después del pago.',
    amounts: 'Importes',
    amountsField: 'Importes en los botones (1–4, separados por comas)',
    min: 'Importe propio mínimo',
    max: 'Importe propio máximo',
    amountsWrong: 'Introduzca de 1 a 4 importes enteros distintos, p. ej. 100, 200, 300.',
    limitsWrong: 'Introduzca un importe entero. El máximo no puede ser menor que el mínimo.',
    newOrder: 'Nueva tarjeta regalo',
    newOrderBody: '{name}, {amount}, pendiente de pago',
    client: 'Cliente',
  },
  it: {
    search: 'Numero d’ordine, codice o nome',
    waiting: 'Carte regalo in attesa di pagamento · {n}',
    item: 'Carta regalo',
    today: 'oggi',
    yesterday: 'ieri',
    self: 'per sé',
    gift: 'da regalare',
    take: 'Incassa',
    ordersFailed: 'Carte regalo ordinate non caricate.',
    list: 'Carte regalo',
    payTitle: 'Pagamento della carta regalo',
    method: 'Metodo di pagamento',
    chooseMethod: 'Scelga come ha pagato il cliente.',
    payNote: 'Incassi {amount} con il POS o in cassa, come sempre. Poi prema il pulsante.',
    paid: 'Pagato · {amount}',
    done: 'Pagati {amount}. {name} ha già la carta regalo nell’app.',
    notConfirmed: 'Nessuna conferma. Prema di nuovo: il pagamento non verrà registrato due volte.',
    saleNotConfirmed:
      'Nessuna conferma. Prema di nuovo: la carta regalo non verrà venduta due volte.',
    alreadyPaid: 'Questa carta regalo è già pagata.',
    wasCancelled: 'Il cliente ha annullato questo ordine. Non incassi.',
    wasExpired: 'Questo ordine è scaduto. Il cliente può ordinare di nuovo la carta regalo.',
    sellInApp: 'Vendi carte regalo nell’app',
    sellInAppHint:
      'Il cliente ordina la carta regalo nella sua app e paga in salone. È valida solo dopo il pagamento.',
    amounts: 'Importi',
    amountsField: 'Importi sui pulsanti (1–4, separati da virgole)',
    min: 'Importo libero minimo',
    max: 'Importo libero massimo',
    amountsWrong: 'Inserisca da 1 a 4 importi interi diversi, ad es. 100, 200, 300.',
    limitsWrong: 'Inserisca un importo intero. Il massimo non può essere inferiore al minimo.',
    newOrder: 'Nuova carta regalo',
    newOrderBody: '{name}, {amount}, in attesa di pagamento',
    client: 'Cliente',
  },
  pt: {
    search: 'Número da encomenda, código ou nome',
    waiting: 'Cartões-oferta à espera de pagamento · {n}',
    item: 'Cartão-oferta',
    today: 'hoje',
    yesterday: 'ontem',
    self: 'para si',
    gift: 'para oferecer',
    take: 'Cobrar',
    ordersFailed: 'Os cartões-oferta encomendados não foram carregados.',
    list: 'Cartões-oferta',
    payTitle: 'Pagamento do cartão-oferta',
    method: 'Como pagou',
    chooseMethod: 'Escolha como o cliente pagou.',
    payNote: 'Receba {amount} no terminal ou na caixa, como habitual. Depois toque no botão.',
    paid: 'Pago · {amount}',
    done: 'Pago {amount}. {name} já tem o cartão-oferta na aplicação.',
    notConfirmed: 'Sem confirmação. Toque novamente: o pagamento não fica registado duas vezes.',
    saleNotConfirmed: 'Sem confirmação. Toque novamente: o cartão-oferta não é vendido duas vezes.',
    alreadyPaid: 'Este cartão-oferta já está pago.',
    wasCancelled: 'O cliente cancelou esta encomenda. Não cobre.',
    wasExpired: 'Esta encomenda expirou. O cliente pode encomendar o cartão-oferta de novo.',
    sellInApp: 'Vender cartões-oferta na aplicação',
    sellInAppHint:
      'O cliente encomenda o cartão-oferta na aplicação e paga no salão. Só funciona depois de pago.',
    amounts: 'Valores',
    amountsField: 'Valores nos botões (1–4, separados por vírgulas)',
    min: 'Valor livre mínimo',
    max: 'Valor livre máximo',
    amountsWrong: 'Introduza 1 a 4 valores inteiros diferentes, p. ex. 100, 200, 300.',
    limitsWrong: 'Introduza um valor inteiro. O máximo não pode ser inferior ao mínimo.',
    newOrder: 'Novo cartão-oferta',
    newOrderBody: '{name}, {amount}, à espera de pagamento',
    client: 'Cliente',
  },
  lv: {
    search: 'Pasūtījuma numurs, kods vai vārds',
    waiting: 'Dāvanu kartes gaida apmaksu · {n}',
    item: 'Dāvanu karte',
    today: 'šodien',
    yesterday: 'vakar',
    self: 'sev',
    gift: 'dāvanai',
    take: 'Pieņemt samaksu',
    ordersFailed: 'Pasūtītās dāvanu kartes neielādējās.',
    list: 'Dāvanu kartes',
    payTitle: 'Dāvanu kartes apmaksa',
    method: 'Kā samaksāja',
    chooseMethod: 'Izvēlieties, kā klients samaksāja.',
    payNote: 'Pieņemiet {amount} ar termināli vai kasē, kā parasti. Pēc tam nospiediet pogu.',
    paid: 'Samaksāts · {amount}',
    done: 'Samaksāts {amount}. Klients: {name}. Dāvanu karte jau ir lietotnē.',
    notConfirmed: 'Nav apstiprinājuma. Nospiediet vēlreiz – maksājums nesaglabāsies divreiz.',
    saleNotConfirmed:
      'Nav apstiprinājuma. Nospiediet vēlreiz – dāvanu karte netiks pārdota divreiz.',
    alreadyPaid: 'Šī dāvanu karte jau ir apmaksāta.',
    wasCancelled: 'Klients atcēla šo pasūtījumu. Naudu nepieņemiet.',
    wasExpired: 'Šī pasūtījuma termiņš ir beidzies. Klients var pasūtīt dāvanu karti vēlreiz.',
    sellInApp: 'Pārdot dāvanu kartes lietotnē',
    sellInAppHint:
      'Klients pasūta dāvanu karti savā lietotnē un maksā salonā. Tā darbojas tikai pēc apmaksas.',
    amounts: 'Summas',
    amountsField: 'Summas uz pogām (1–4, atdalītas ar komatu)',
    min: 'Mazākā paša izvēlētā summa',
    max: 'Lielākā paša izvēlētā summa',
    amountsWrong: 'Ievadiet no 1 līdz 4 dažādām veselām summām, piem., 100, 200, 300.',
    limitsWrong: 'Ievadiet veselu summu. Lielākā nevar būt mazāka par mazāko.',
    newOrder: 'Jauna dāvanu karte',
    newOrderBody: '{name}, {amount}, gaida apmaksu',
    client: 'Klients',
  },
  et: {
    search: 'Tellimuse number, kood või nimi',
    waiting: 'Maksmist ootavad kinkekaardid · {n}',
    item: 'Kinkekaart',
    today: 'täna',
    yesterday: 'eile',
    self: 'endale',
    gift: 'kingituseks',
    take: 'Võta makse vastu',
    ordersFailed: 'Tellitud kinkekaartide laadimine ebaõnnestus.',
    list: 'Kinkekaardid',
    payTitle: 'Kinkekaardi eest tasumine',
    method: 'Kuidas maksti',
    chooseMethod: 'Valige, kuidas klient maksis.',
    payNote:
      'Võtke {amount} vastu terminali või kassa kaudu nagu tavaliselt. Seejärel vajutage nuppu.',
    paid: 'Makstud · {amount}',
    done: 'Makstud {amount}. Kinkekaart on juba kliendi rakenduses: {name}.',
    notConfirmed: 'Kinnitust pole. Vajutage uuesti – makset topelt ei salvestata.',
    saleNotConfirmed: 'Kinnitust pole. Vajutage uuesti – kinkekaarti topelt ei müüda.',
    alreadyPaid: 'See kinkekaart on juba makstud.',
    wasCancelled: 'Klient tühistas selle tellimuse. Ärge raha vastu võtke.',
    wasExpired: 'See tellimus on aegunud. Klient saab kinkekaardi uuesti tellida.',
    sellInApp: 'Müü kinkekaarte rakenduses',
    sellInAppHint:
      'Klient tellib kinkekaardi oma rakenduses ja maksab salongis. Kinkekaart hakkab kehtima alles pärast maksmist.',
    amounts: 'Summad',
    amountsField: 'Summad nuppudel (1–4, komaga eraldatud)',
    min: 'Väikseim vaba summa',
    max: 'Suurim vaba summa',
    amountsWrong: 'Sisestage 1–4 erinevat täissummat, nt 100, 200, 300.',
    limitsWrong: 'Sisestage täissumma. Suurim ei saa olla väikseimast väiksem.',
    newOrder: 'Uus kinkekaart',
    newOrderBody: '{name}, {amount}, ootab maksmist',
    client: 'Klient',
  },
  cs: {
    search: 'Číslo objednávky, kód nebo jméno',
    waiting: 'Poukazy čekající na platbu · {n}',
    item: 'Dárkový poukaz',
    today: 'dnes',
    yesterday: 'včera',
    self: 'pro sebe',
    gift: 'jako dárek',
    take: 'Přijmout platbu',
    ordersFailed: 'Objednané poukazy se nepodařilo načíst.',
    list: 'Dárkové poukazy',
    payTitle: 'Platba za poukaz',
    method: 'Způsob platby',
    chooseMethod: 'Vyberte, jak klient zaplatil.',
    payNote:
      'Přijměte {amount} přes terminál nebo pokladnu jako obvykle. Pak klepněte na tlačítko.',
    paid: 'Zaplaceno · {amount}',
    done: 'Zaplaceno {amount}. Klient {name} už má poukaz v aplikaci.',
    notConfirmed: 'Bez potvrzení. Klepněte ještě jednou — platba se neuloží dvakrát.',
    saleNotConfirmed: 'Bez potvrzení. Klepněte ještě jednou — poukaz se neprodá dvakrát.',
    alreadyPaid: 'Tento poukaz už je zaplacený.',
    wasCancelled: 'Klient tuto objednávku zrušil. Neberte peníze.',
    wasExpired: 'Tato objednávka vypršela. Klient si může poukaz objednat znovu.',
    sellInApp: 'Prodávat poukazy v aplikaci',
    sellInAppHint:
      'Klient si poukaz objedná ve své aplikaci a zaplatí v salonu. Poukaz začne platit až po zaplacení.',
    amounts: 'Částky',
    amountsField: 'Částky na tlačítkách (1–4, oddělené čárkou)',
    min: 'Nejmenší vlastní částka',
    max: 'Největší vlastní částka',
    amountsWrong: 'Zadejte 1 až 4 různé celé částky, např. 100, 200, 300.',
    limitsWrong: 'Zadejte celou částku. Největší nesmí být menší než nejmenší.',
    newOrder: 'Nový dárkový poukaz',
    newOrderBody: '{name}, {amount}, čeká na platbu',
    client: 'Klient',
  },
  sk: {
    search: 'Číslo objednávky, kód alebo meno',
    waiting: 'Darčekové poukážky čakajú na platbu · {n}',
    item: 'Darčeková poukážka',
    today: 'dnes',
    yesterday: 'včera',
    self: 'pre seba',
    gift: 'ako darček',
    take: 'Prijať platbu',
    ordersFailed: 'Objednané darčekové poukážky sa nenačítali.',
    list: 'Darčekové poukážky',
    payTitle: 'Platba za darčekovú poukážku',
    method: 'Spôsob platby',
    chooseMethod: 'Vyberte, ako klient zaplatil.',
    payNote:
      'Prijmite {amount} cez terminál alebo pokladňu ako obvykle. Potom ťuknite na tlačidlo.',
    paid: 'Zaplatené · {amount}',
    done: 'Zaplatené {amount}. Darčeková poukážka je už v aplikácii klienta: {name}.',
    notConfirmed: 'Chýba potvrdenie. Ťuknite znova – platba sa nezapíše dvakrát.',
    saleNotConfirmed: 'Chýba potvrdenie. Ťuknite znova – darčeková poukážka sa nepredá dvakrát.',
    alreadyPaid: 'Táto darčeková poukážka je už zaplatená.',
    wasCancelled: 'Klient túto objednávku zrušil. Neprijímajte peniaze.',
    wasExpired:
      'Platnosť tejto objednávky vypršala. Klient si môže darčekovú poukážku objednať znova.',
    sellInApp: 'Predávať darčekové poukážky v aplikácii',
    sellInAppHint:
      'Klient si darčekovú poukážku objedná vo svojej aplikácii a zaplatí v salóne. Platí až po zaplatení.',
    amounts: 'Sumy',
    amountsField: 'Sumy na tlačidlách (1 – 4, oddelené čiarkou)',
    min: 'Najnižšia vlastná suma',
    max: 'Najvyššia vlastná suma',
    amountsWrong: 'Zadajte 1 až 4 rôzne celé sumy, napr. 100, 200, 300.',
    limitsWrong: 'Zadajte celú sumu. Najvyššia nesmie byť nižšia ako najnižšia.',
    newOrder: 'Nová darčeková poukážka',
    newOrderBody: '{name}, {amount}, čaká na platbu',
    client: 'Klient',
  },
  nl: {
    search: 'Bestelnummer, code of naam',
    waiting: 'Cadeaubonnen wachten op betaling · {n}',
    item: 'Cadeaubon',
    today: 'vandaag',
    yesterday: 'gisteren',
    self: 'voor zichzelf',
    gift: 'als cadeau',
    take: 'Betaling aannemen',
    ordersFailed: 'Bestelde cadeaubonnen laden is niet gelukt.',
    list: 'Cadeaubonnen',
    payTitle: 'Betaling van de cadeaubon',
    method: 'Betaalwijze',
    chooseMethod: 'Kies hoe de klant heeft betaald.',
    payNote:
      'Neem {amount} aan met de pinautomaat of contant, zoals altijd. Tik daarna op de knop.',
    paid: 'Betaald · {amount}',
    done: '{amount} betaald. {name} heeft de cadeaubon al in de app.',
    notConfirmed: 'Geen bevestiging. Tik nog een keer: de betaling wordt niet dubbel opgeslagen.',
    saleNotConfirmed:
      'Geen bevestiging. Tik nog een keer: de cadeaubon wordt niet dubbel verkocht.',
    alreadyPaid: 'Deze cadeaubon is al betaald.',
    wasCancelled: 'De klant heeft deze bestelling geannuleerd. Neem geen geld aan.',
    wasExpired: 'Deze bestelling is verlopen. De klant kan opnieuw een cadeaubon bestellen.',
    sellInApp: 'Cadeaubonnen verkopen in de app',
    sellInAppHint:
      'De klant bestelt een cadeaubon in de eigen app en betaalt in de salon. De cadeaubon is pas geldig na betaling.',
    amounts: 'Bedragen',
    amountsField: 'Bedragen op de knoppen (1–4, gescheiden door komma’s)',
    min: 'Laagste eigen bedrag',
    max: 'Hoogste eigen bedrag',
    amountsWrong: 'Vul 1 tot 4 verschillende hele bedragen in, bijv. 100, 200, 300.',
    limitsWrong: 'Vul een heel bedrag in. Het hoogste mag niet lager zijn dan het laagste.',
    newOrder: 'Nieuwe cadeaubon',
    newOrderBody: '{name}, {amount}, wacht op betaling',
    client: 'Klant',
  },
  ro: {
    search: 'Numărul comenzii, cod sau nume',
    waiting: 'Carduri cadou care așteaptă plata · {n}',
    item: 'Card cadou',
    today: 'azi',
    yesterday: 'ieri',
    self: 'pentru sine',
    gift: 'cadou',
    take: 'Încasează',
    ordersFailed: 'Cardurile cadou comandate nu au putut fi încărcate.',
    list: 'Carduri cadou',
    payTitle: 'Plata cardului cadou',
    method: 'Cum a plătit',
    chooseMethod: 'Alegeți cum a plătit clientul.',
    payNote: 'Încasați {amount} la terminal sau în casă, ca de obicei. Apoi apăsați butonul.',
    paid: 'Plătit · {amount}',
    done: 'Plătit: {amount}. {name} are deja cardul cadou în aplicație.',
    notConfirmed: 'Fără confirmare. Apăsați din nou — plata nu se înregistrează de două ori.',
    saleNotConfirmed: 'Fără confirmare. Apăsați din nou — cardul cadou nu se vinde de două ori.',
    alreadyPaid: 'Acest card cadou este deja plătit.',
    wasCancelled: 'Clientul a anulat această comandă. Nu luați banii.',
    wasExpired: 'Această comandă a expirat. Clientul poate comanda din nou cardul cadou.',
    sellInApp: 'Vinde carduri cadou în aplicație',
    sellInAppHint:
      'Clientul comandă cardul cadou în aplicația lui și plătește la salon. Cardul funcționează abia după plată.',
    amounts: 'Sume',
    amountsField: 'Sumele de pe butoane (1–4, separate prin virgulă)',
    min: 'Cea mai mică sumă proprie',
    max: 'Cea mai mare sumă proprie',
    amountsWrong: 'Introduceți 1–4 sume întregi diferite, de ex. 100, 200, 300.',
    limitsWrong: 'Introduceți o sumă întreagă. Cea mai mare nu poate fi sub cea mai mică.',
    newOrder: 'Card cadou nou',
    newOrderBody: '{name}, {amount}, așteaptă plata',
    client: 'Client',
  },
  bg: {
    search: 'Номер на поръчка, код или име',
    waiting: 'Ваучери, които чакат плащане · {n}',
    item: 'Подаръчен ваучер',
    today: 'днес',
    yesterday: 'вчера',
    self: 'за себе си',
    gift: 'за подарък',
    take: 'Приемане на плащане',
    ordersFailed: 'Поръчаните ваучери не се заредиха.',
    list: 'Подаръчни ваучери',
    payTitle: 'Плащане на ваучер',
    method: 'Начин на плащане',
    chooseMethod: 'Изберете как е платил клиентът.',
    payNote:
      'Приемете {amount} през терминала или касата, както обикновено. После натиснете бутона.',
    paid: 'Платено · {amount}',
    done: 'Платено: {amount}. Ваучерът вече е в приложението на клиента: {name}.',
    notConfirmed: 'Няма потвърждение. Натиснете отново — плащането няма да се запише два пъти.',
    saleNotConfirmed: 'Няма потвърждение. Натиснете отново — ваучерът няма да се продаде два пъти.',
    alreadyPaid: 'Този ваучер вече е платен.',
    wasCancelled: 'Клиентът е отменил тази поръчка. Не вземайте пари.',
    wasExpired: 'Тази поръчка е изтекла. Клиентът може да поръча ваучера отново.',
    sellInApp: 'Продажба на ваучери в приложението',
    sellInAppHint:
      'Клиентът поръчва ваучер в своето приложение и плаща в салона. Ваучерът е валиден едва след плащането.',
    amounts: 'Суми',
    amountsField: 'Суми на бутоните (1–4, разделени със запетая)',
    min: 'Най-малка сума по избор',
    max: 'Най-голяма сума по избор',
    amountsWrong: 'Въведете от 1 до 4 различни цели суми, напр. 100, 200, 300.',
    limitsWrong: 'Въведете цяла сума. Най-голямата не може да е под най-малката.',
    newOrder: 'Нов подаръчен ваучер',
    newOrderBody: '{name}, {amount}, чака плащане',
    client: 'Клиент',
  },
  hr: {
    search: 'Broj narudžbe, kod ili ime',
    waiting: 'Poklon bonovi čekaju plaćanje · {n}',
    item: 'Poklon bon',
    today: 'danas',
    yesterday: 'jučer',
    self: 'za sebe',
    gift: 'za poklon',
    take: 'Naplati',
    ordersFailed: 'Naručeni poklon bonovi nisu učitani.',
    list: 'Poklon bonovi',
    payTitle: 'Plaćanje poklon bona',
    method: 'Način plaćanja',
    chooseMethod: 'Odaberite kako je klijent platio.',
    payNote: 'Naplatite {amount} terminalom ili u gotovini, kao i obično. Zatim dodirnite gumb.',
    paid: 'Plaćeno · {amount}',
    done: 'Plaćeno {amount}. Poklon bon je već u aplikaciji klijenta: {name}.',
    notConfirmed: 'Nema potvrde. Dodirnite još jednom — plaćanje se neće spremiti dvaput.',
    saleNotConfirmed: 'Nema potvrde. Dodirnite još jednom — poklon bon se neće prodati dvaput.',
    alreadyPaid: 'Ovaj je poklon bon već plaćen.',
    wasCancelled: 'Klijent je otkazao ovu narudžbu. Nemojte uzimati novac.',
    wasExpired: 'Ova je narudžba istekla. Klijent može ponovno naručiti poklon bon.',
    sellInApp: 'Prodaj poklon bonove u aplikaciji',
    sellInAppHint:
      'Klijent naručuje poklon bon u svojoj aplikaciji i plaća u salonu. Poklon bon vrijedi tek nakon plaćanja.',
    amounts: 'Iznosi',
    amountsField: 'Iznosi na gumbima (1–4, odvojeni zarezom)',
    min: 'Najmanji vlastiti iznos',
    max: 'Najveći vlastiti iznos',
    amountsWrong: 'Unesite od 1 do 4 različita cijela iznosa, npr. 100, 200, 300.',
    limitsWrong: 'Unesite cijeli iznos. Najveći ne može biti manji od najmanjeg.',
    newOrder: 'Novi poklon bon',
    newOrderBody: '{name}, {amount}, čeka plaćanje',
    client: 'Klijent',
  },
  sl: {
    search: 'Številka naročila, koda ali ime',
    waiting: 'Darilni boni čakajo na plačilo · {n}',
    item: 'Darilni bon',
    today: 'danes',
    yesterday: 'včeraj',
    self: 'zase',
    gift: 'za darilo',
    take: 'Sprejmi plačilo',
    ordersFailed: 'Naročenih darilnih bonov ni bilo mogoče naložiti.',
    list: 'Darilni boni',
    payTitle: 'Plačilo darilnega bona',
    method: 'Način plačila',
    chooseMethod: 'Izberite, kako je stranka plačala.',
    payNote: 'Sprejmite {amount} prek terminala ali blagajne, kot običajno. Nato pritisnite gumb.',
    paid: 'Plačano · {amount}',
    done: 'Plačano: {amount}. Darilni bon je že v aplikaciji stranke: {name}.',
    notConfirmed: 'Ni potrditve. Pritisnite še enkrat — plačilo se ne bo shranilo dvakrat.',
    saleNotConfirmed: 'Ni potrditve. Pritisnite še enkrat — darilni bon se ne bo prodal dvakrat.',
    alreadyPaid: 'Ta darilni bon je že plačan.',
    wasCancelled: 'Stranka je preklicala to naročilo. Ne sprejmite denarja.',
    wasExpired: 'To naročilo je poteklo. Stranka lahko znova naroči darilni bon.',
    sellInApp: 'Prodajaj darilne bone v aplikaciji',
    sellInAppHint:
      'Stranka naroči darilni bon v svoji aplikaciji in plača v salonu. Bon velja šele po plačilu.',
    amounts: 'Zneski',
    amountsField: 'Zneski na gumbih (1–4, ločeni z vejico)',
    min: 'Najmanjši poljubni znesek',
    max: 'Največji poljubni znesek',
    amountsWrong: 'Vnesite od 1 do 4 različne cele zneske, npr. 100, 200, 300.',
    limitsWrong: 'Vnesite cel znesek. Največji ne sme biti manjši od najmanjšega.',
    newOrder: 'Nov darilni bon',
    newOrderBody: '{name}, {amount}, čaka na plačilo',
    client: 'Stranka',
  },
  da: {
    search: 'Ordrenummer, kode eller navn',
    waiting: 'Gavekort, der venter på betaling · {n}',
    item: 'Gavekort',
    today: 'i dag',
    yesterday: 'i går',
    self: 'til sig selv',
    gift: 'som gave',
    take: 'Tag imod betaling',
    ordersFailed: 'De bestilte gavekort blev ikke indlæst.',
    list: 'Gavekort',
    payTitle: 'Betaling for gavekort',
    method: 'Betalingsmåde',
    chooseMethod: 'Vælg, hvordan kunden betalte.',
    payNote:
      'Tag imod {amount} på terminalen eller i kassen som normalt. Tryk derefter på knappen.',
    paid: 'Betalt · {amount}',
    done: '{amount} er betalt. {name} har allerede gavekortet i appen.',
    notConfirmed: 'Ingen bekræftelse. Tryk igen – betalingen bliver ikke registreret to gange.',
    saleNotConfirmed: 'Ingen bekræftelse. Tryk igen – gavekortet bliver ikke solgt to gange.',
    alreadyPaid: 'Gavekortet er allerede betalt.',
    wasCancelled: 'Kunden har annulleret ordren. Tag ikke imod penge.',
    wasExpired: 'Ordren er udløbet. Kunden kan bestille gavekortet igen.',
    sellInApp: 'Sælg gavekort i appen',
    sellInAppHint:
      'Kunden bestiller gavekortet i sin app og betaler i salonen. Det kan først bruges, når det er betalt.',
    amounts: 'Beløb',
    amountsField: 'Beløb på knapperne (1–4, adskilt med komma)',
    min: 'Mindste valgfrie beløb',
    max: 'Største valgfrie beløb',
    amountsWrong: 'Indtast 1 til 4 forskellige hele beløb, f.eks. 100, 200, 300.',
    limitsWrong: 'Indtast et helt beløb. Det største må ikke være mindre end det mindste.',
    newOrder: 'Nyt gavekort',
    newOrderBody: '{name}, {amount}, venter på betaling',
    client: 'Kunde',
  },
  sv: {
    search: 'Beställningsnummer, kod eller namn',
    waiting: 'Presentkort som väntar på betalning · {n}',
    item: 'Presentkort',
    today: 'i dag',
    yesterday: 'i går',
    self: 'till sig själv',
    gift: 'som present',
    take: 'Ta betalt',
    ordersFailed: 'De beställda presentkorten kunde inte laddas.',
    list: 'Presentkort',
    payTitle: 'Betalning för presentkort',
    method: 'Betalsätt',
    chooseMethod: 'Välj hur kunden betalade.',
    payNote: 'Ta emot {amount} via terminalen eller kassan som vanligt. Tryck sedan på knappen.',
    paid: 'Betalt · {amount}',
    done: '{amount} har betalats. {name} har nu presentkortet i appen.',
    notConfirmed: 'Ingen bekräftelse. Tryck en gång till – betalningen sparas inte två gånger.',
    saleNotConfirmed:
      'Ingen bekräftelse. Tryck en gång till – presentkortet säljs inte två gånger.',
    alreadyPaid: 'Det här presentkortet är redan betalt.',
    wasCancelled: 'Kunden har avbrutit beställningen. Ta inte betalt.',
    wasExpired: 'Beställningen har gått ut. Kunden kan beställa presentkortet på nytt.',
    sellInApp: 'Sälj presentkort i appen',
    sellInAppHint:
      'Kunden beställer presentkortet i sin app och betalar i salongen. Det börjar gälla först när det är betalt.',
    amounts: 'Belopp',
    amountsField: 'Belopp på knapparna (1–4, åtskilda med kommatecken)',
    min: 'Lägsta egna belopp',
    max: 'Högsta egna belopp',
    amountsWrong: 'Ange 1 till 4 olika hela belopp, t.ex. 100, 200, 300.',
    limitsWrong: 'Ange ett helt belopp. Det högsta får inte vara lägre än det lägsta.',
    newOrder: 'Nytt presentkort',
    newOrderBody: '{name}, {amount}, väntar på betalning',
    client: 'Kund',
  },
  fi: {
    search: 'Tilausnumero, koodi tai nimi',
    waiting: 'Maksua odottavat lahjakortit · {n}',
    item: 'Lahjakortti',
    today: 'tänään',
    yesterday: 'eilen',
    self: 'itselle',
    gift: 'lahjaksi',
    take: 'Ota maksu',
    ordersFailed: 'Tilattuja lahjakortteja ei voitu ladata.',
    list: 'Lahjakortit',
    payTitle: 'Lahjakortin maksu',
    method: 'Maksutapa',
    chooseMethod: 'Valitse, miten asiakas maksoi.',
    payNote: 'Ota {amount} maksupäätteellä tai kassaan kuten yleensä. Paina sitten painiketta.',
    paid: 'Maksettu · {amount}',
    done: 'Maksettu {amount}. Lahjakortti on jo asiakkaan sovelluksessa: {name}.',
    notConfirmed: 'Ei vahvistusta. Paina uudelleen – maksu ei tallennu kahdesti.',
    saleNotConfirmed: 'Ei vahvistusta. Paina uudelleen – lahjakorttia ei myydä kahdesti.',
    alreadyPaid: 'Tämä lahjakortti on jo maksettu.',
    wasCancelled: 'Asiakas perui tämän tilauksen. Älä ota rahaa.',
    wasExpired: 'Tämä tilaus on vanhentunut. Asiakas voi tilata lahjakortin uudelleen.',
    sellInApp: 'Myy lahjakortteja sovelluksessa',
    sellInAppHint:
      'Asiakas tilaa lahjakortin omassa sovelluksessaan ja maksaa salongissa. Kortti toimii vasta maksun jälkeen.',
    amounts: 'Summat',
    amountsField: 'Painikkeiden summat (1–4, pilkuilla erotettuna)',
    min: 'Pienin oma summa',
    max: 'Suurin oma summa',
    amountsWrong: 'Anna 1–4 eri kokonaista summaa, esim. 100, 200, 300.',
    limitsWrong: 'Anna kokonainen summa. Suurin ei voi olla pienempi kuin pienin.',
    newOrder: 'Uusi lahjakortti',
    newOrderBody: '{name}, {amount}, odottaa maksua',
    client: 'Asiakas',
  },
  el: {
    search: 'Αριθμός παραγγελίας, κωδικός ή όνομα',
    waiting: 'Δωροκάρτες που αναμένουν πληρωμή · {n}',
    item: 'Δωροκάρτα',
    today: 'σήμερα',
    yesterday: 'χθες',
    self: 'για προσωπική χρήση',
    gift: 'για δώρο',
    take: 'Είσπραξη',
    ordersFailed: 'Οι παραγγελίες δωροκαρτών δεν φορτώθηκαν.',
    list: 'Δωροκάρτες',
    payTitle: 'Πληρωμή δωροκάρτας',
    method: 'Τρόπος πληρωμής',
    chooseMethod: 'Επιλέξτε πώς πλήρωσε ο πελάτης.',
    payNote: 'Εισπράξτε {amount} με τερματικό ή μετρητά, όπως συνήθως. Μετά πατήστε το κουμπί.',
    paid: 'Πληρώθηκε · {amount}',
    done: 'Πληρώθηκαν {amount}. Η δωροκάρτα είναι ήδη στην εφαρμογή του πελάτη: {name}.',
    notConfirmed: 'Δεν υπάρχει επιβεβαίωση. Πατήστε ξανά — η πληρωμή δεν θα αποθηκευτεί δύο φορές.',
    saleNotConfirmed:
      'Δεν υπάρχει επιβεβαίωση. Πατήστε ξανά — η δωροκάρτα δεν θα πωληθεί δύο φορές.',
    alreadyPaid: 'Αυτή η δωροκάρτα έχει ήδη πληρωθεί.',
    wasCancelled: 'Ο πελάτης ακύρωσε αυτή την παραγγελία. Μην εισπράξετε χρήματα.',
    wasExpired: 'Αυτή η παραγγελία έληξε. Ο πελάτης μπορεί να παραγγείλει ξανά δωροκάρτα.',
    sellInApp: 'Πώληση δωροκαρτών στην εφαρμογή',
    sellInAppHint:
      'Ο πελάτης παραγγέλνει τη δωροκάρτα στην εφαρμογή του και πληρώνει στο σαλόνι. Ισχύει μόνο αφού πληρωθεί.',
    amounts: 'Ποσά',
    amountsField: 'Ποσά στα κουμπιά (1–4, χωρισμένα με κόμμα)',
    min: 'Ελάχιστο ποσό επιλογής',
    max: 'Μέγιστο ποσό επιλογής',
    amountsWrong: 'Γράψτε 1 έως 4 διαφορετικά ακέραια ποσά, π.χ. 100, 200, 300.',
    limitsWrong: 'Γράψτε ακέραιο ποσό. Το μέγιστο δεν μπορεί να είναι μικρότερο από το ελάχιστο.',
    newOrder: 'Νέα δωροκάρτα',
    newOrderBody: '{name}, {amount}, αναμένει πληρωμή',
    client: 'Πελάτης',
  },
  hu: {
    search: 'Rendelésszám, kód vagy név',
    waiting: 'Fizetésre váró ajándékkártyák · {n}',
    item: 'Ajándékkártya',
    today: 'ma',
    yesterday: 'tegnap',
    self: 'saját részre',
    gift: 'ajándékba',
    take: 'Fizetés átvétele',
    ordersFailed: 'Nem sikerült betölteni a megrendelt ajándékkártyákat.',
    list: 'Ajándékkártyák',
    payTitle: 'Ajándékkártya kifizetése',
    method: 'Mivel fizetett',
    chooseMethod: 'Válassza ki, mivel fizetett a vendég.',
    payNote:
      'Vegye át a fizetést terminálon vagy a kasszánál, a szokott módon: {amount}. Utána nyomja meg a gombot.',
    paid: 'Kifizetve · {amount}',
    done: 'Kifizetve: {amount}. {name} már látja az ajándékkártyát az alkalmazásban.',
    notConfirmed: 'Nincs visszaigazolás. Nyomja meg újra – a fizetést nem rögzítjük kétszer.',
    saleNotConfirmed:
      'Nincs visszaigazolás. Nyomja meg újra – az ajándékkártyát nem adjuk el kétszer.',
    alreadyPaid: 'Ez az ajándékkártya már ki van fizetve.',
    wasCancelled: 'A vendég törölte ezt a rendelést. Ne vegyen át pénzt.',
    wasExpired: 'Ez a rendelés lejárt. A vendég újra megrendelheti az ajándékkártyát.',
    sellInApp: 'Ajándékkártyák eladása az alkalmazásban',
    sellInAppHint:
      'A vendég a saját alkalmazásában rendeli meg az ajándékkártyát, és a szalonban fizet. A kártya csak a fizetés után használható.',
    amounts: 'Összegek',
    amountsField: 'Összegek a gombokon (1–4, vesszővel elválasztva)',
    min: 'Legkisebb egyedi összeg',
    max: 'Legnagyobb egyedi összeg',
    amountsWrong: 'Írjon be 1–4 különböző egész összeget, pl. 100, 200, 300.',
    limitsWrong: 'Írjon be egész összeget. A legnagyobb nem lehet kisebb a legkisebbnél.',
    newOrder: 'Új ajándékkártya',
    newOrderBody: '{name}, {amount}, fizetésre vár',
    client: 'Vendég',
  },
} satisfies Record<Locale, Record<string, string>>;
export type OrderWords = (typeof orderWords)['pl'];

/** What the till buttons offer; the till has no other way to take a voucher order. */
export const ORDER_METHODS = ['cash', 'card', 'blik'] as const;
export type OrderMethod = (typeof ORDER_METHODS)[number];

/** "200 zł": vouchers are sold for whole amounts, so no ",00" (it stays for anything else). */
export function voucherMoney(grosze: number, currency: string, locale: Locale): string {
  if (!Number.isSafeInteger(grosze) || grosze < 0) return '—';
  const text = formatPrice(grosze, currency, locale);
  return grosze % 100 ? text : text.replace(/[.,]00(?!\d)/, '');
}

const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/gi, 'l').toLowerCase().trim();

export function orderClient(order: GiftVoucherOrder, w: OrderWords) {
  return (typeof order.clientName === 'string' && order.clientName.trim()) || w.client;
}

const validOrderAmount = (grosze: number) =>
  Number.isSafeInteger(grosze) && grosze > 0 && grosze <= 10_000_000 && grosze % 100 === 0;

export function payableOrder(order: GiftVoucherOrder) {
  return (
    order?.status === 'waiting' &&
    typeof order.id === 'string' &&
    order.id.trim() !== '' &&
    Number.isSafeInteger(order.number) &&
    order.number > 0 &&
    validOrderAmount(order.amountGrosze)
  );
}

/** The waiting orders by number ("4821", "№ 4821") or by a part of the client's name. */
export function findOrders(orders: GiftVoucherOrder[], typed: string): GiftVoucherOrder[] {
  if (!Array.isArray(orders)) return [];
  const text = plain(typed);
  if (!text) return orders;
  const number = /^(?:№|nr|no\.?|#)?\s*(\d+)$/.exec(text)?.[1];
  return orders.filter((order) =>
    number
      ? String(order?.number).startsWith(number)
      : typeof order?.clientName === 'string' && plain(order.clientName).includes(text),
  );
}

/** "№ 4821 · dziś, 12:40 · na prezent" */
export function orderLine(
  order: Pick<GiftVoucherOrder, 'number' | 'date' | 'time' | 'gift'>,
  today: string,
  w: OrderWords,
): string {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  const day =
    order.date === today
      ? w.today
      : order.date === yesterday
        ? w.yesterday
        : typeof order.date === 'string'
          ? twelveHours()
            ? `${dayAndMonth(order.date)}/${order.date.slice(0, 4)}`
            : order.date.split('-').reverse().join('.')
          : '';
  const when = [day, typeof order.time === 'string' && clockText(order.time)]
    .filter(Boolean)
    .join(', ');
  const recipient = typeof order.gift === 'boolean' ? (order.gift ? w.gift : w.self) : '';
  return [order.number && `№ ${order.number}`, when, recipient].filter(Boolean).join(' · ');
}

export type OrderPayFailure = { text: string; closed: boolean };
/** `closed`: nothing more to pay here, the list has to be read again. */
export function orderPayError(error: unknown, t: Dictionary, w: OrderWords): OrderPayFailure {
  const gone = {
    VOUCHER_ORDER_PAID: w.alreadyPaid,
    VOUCHER_ORDER_CANCELLED: w.wasCancelled,
    VOUCHER_ORDER_EXPIRED: w.wasExpired,
  }[(error instanceof ApiError && error.code) || ''];
  if (gone) return { text: gone, closed: true };
  if (uncertainVoucherWrite(error)) return { text: w.notConfirmed, closed: false };
  return { text: voucherErrorText(error, t), closed: false };
}

const wholeAmount = (text: string) => {
  const amount = parseTip(text);
  return amount && amount % 100 === 0 ? amount : null;
};
export const amountsText = (amounts: number[]) =>
  Array.isArray(amounts) && amounts.every(validOrderAmount)
    ? amounts.map((x) => x / 100).join(', ')
    : '';

export interface SellingForm {
  amounts: string;
  min: string;
  max: string;
}
export const sellingForm = (s: GiftVoucherSettings): SellingForm => ({
  amounts: amountsText(s?.presetsGrosze),
  min: amountsText([s?.minGrosze]),
  max: amountsText([s?.maxGrosze]),
});

/** The owner's amounts, or the field that has to be corrected. */
export function readSellingForm(
  form: SellingForm,
): Omit<GiftVoucherSettings, 'enabled'> | { wrong: 'amounts' | 'min' | 'max' } {
  const typed = form.amounts
    .split(/[,;]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map(wholeAmount);
  const presetsGrosze = typed.filter((x): x is number => x !== null);
  if (
    !typed.length ||
    typed.length > 4 ||
    presetsGrosze.length !== typed.length ||
    new Set(presetsGrosze).size !== typed.length
  )
    return { wrong: 'amounts' };
  const minGrosze = wholeAmount(form.min);
  if (!minGrosze) return { wrong: 'min' };
  const maxGrosze = wholeAmount(form.max);
  if (!maxGrosze || maxGrosze < minGrosze) return { wrong: 'max' };
  return { presetsGrosze: presetsGrosze.sort((a, b) => a - b), minGrosze, maxGrosze };
}

export const orderKey = () =>
  `order-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

export const orderDone = (
  order: GiftVoucherOrder,
  currency: string,
  locale: Locale,
  w: OrderWords,
) =>
  fill(w.done, {
    amount: voucherMoney(order.amountGrosze, currency, locale),
    name: orderClient(order, w),
  });

speakAmerican(orderWords, {
  en: {
    waiting: 'Gift cards waiting for payment · {n}',
    item: 'Gift card',
    ordersFailed: 'Ordered gift cards did not load.',
    list: 'Gift cards',
    payTitle: 'Gift card payment',
    payNote: 'Take {amount} by card reader or cash as usual. Then press the button.',
    done: '{amount} paid. {name} already has the gift card in the app.',
    saleNotConfirmed: 'Not confirmed. Press again — the gift card will not be sold twice.',
    alreadyPaid: 'This gift card is already paid.',
    wasCancelled: 'The client canceled this order. Do not take the money.',
    wasExpired: 'This order has expired. The client can order a gift card again.',
    sellInApp: 'Sell gift cards in the app',
    sellInAppHint:
      'The client orders a gift card in their app and pays at the salon. The gift card works only once paid.',
    newOrder: 'New gift card',
  },
  es: {
    waiting: 'Tarjetas de regalo pendientes de pago · {n}',
    item: 'Tarjeta de regalo',
    ordersFailed: 'No se cargaron las tarjetas de regalo pedidas.',
    list: 'Tarjetas de regalo',
    payTitle: 'Pago de la tarjeta de regalo',
    payNote: 'Cobre {amount} con el terminal o en caja, como siempre. Después toque el botón.',
    done: 'Pagado {amount}. {name} ya tiene la tarjeta de regalo en la aplicación.',
    notConfirmed: 'Sin confirmación. Toque otra vez: el pago no se guardará dos veces.',
    saleNotConfirmed:
      'Sin confirmación. Toque otra vez: la tarjeta de regalo no se venderá dos veces.',
    alreadyPaid: 'Esta tarjeta de regalo ya está pagada.',
    wasExpired: 'Este pedido ha vencido. El cliente puede pedir la tarjeta de regalo de nuevo.',
    sellInApp: 'Vender tarjetas de regalo en la aplicación',
    sellInAppHint:
      'El cliente pide la tarjeta de regalo en su aplicación y paga en el salón. Solo funciona después del pago.',
    amountsWrong: 'Ingrese de 1 a 4 importes enteros distintos, p. ej. 100, 200, 300.',
    limitsWrong: 'Ingrese un importe entero. El máximo no puede ser menor que el mínimo.',
    newOrder: 'Nueva tarjeta de regalo',
  },
});
