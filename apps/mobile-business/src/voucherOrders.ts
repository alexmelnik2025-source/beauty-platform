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
    wasCancelled: 'El cliente anuló este pedido. No cobre.',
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
          ? order.date.split('-').reverse().join('.')
          : '';
  const when = [day, typeof order.time === 'string' && order.time].filter(Boolean).join(', ');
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
