import type { Locale, Prisma, ShopOrder, ShopReturn, Location } from '../generated/prisma/client';
import { queueSalonMail } from './shipping-mail';

const statuses = ['submitted', 'accepted', 'received', 'refunded', 'rejected'] as const;
const subjects: Record<Locale, [string, string, string, string, string]> = {
  pl: [
    'Zgłoszenie wysłane',
    'Zgłoszenie przyjęte',
    'Towar odebrany przez sprzedawcę',
    'Sprzedawca potwierdził zwrot pieniędzy',
    'Zgłoszenie odrzucone',
  ],
  en: [
    'Request submitted',
    'Request accepted',
    'Goods received by seller',
    'Seller confirmed refund',
    'Request rejected',
  ],
  uk: [
    'Заяву подано',
    'Заяву прийнято',
    'Продавець отримав товар',
    'Продавець підтвердив повернення коштів',
    'Заяву відхилено',
  ],
  ru: [
    'Обращение подано',
    'Обращение принято',
    'Продавец получил товар',
    'Продавец подтвердил возврат денег',
    'Обращение отклонено',
  ],
  sq: [
    'Kërkesa u dorëzua',
    'Kërkesa u pranua',
    'Shitësi mori mallin',
    'Shitësi konfirmoi rimbursimin',
    'Kërkesa u refuzua',
  ],
  tr: [
    'Talep gönderildi',
    'Talep kabul edildi',
    'Satıcı ürünü aldı',
    'Satıcı para iadesini onayladı',
    'Talep reddedildi',
  ],
  lt: [
    'Prašymas pateiktas',
    'Prašymas priimtas',
    'Pardavėjas gavo prekę',
    'Pardavėjas patvirtino pinigų grąžinimą',
    'Prašymas atmestas',
  ],
  de: [
    'Anfrage eingereicht',
    'Anfrage angenommen',
    'Ware beim Verkäufer eingegangen',
    'Erstattung vom Verkäufer bestätigt',
    'Anfrage abgelehnt',
  ],
  fr: [
    'Demande envoyée',
    'Demande acceptée',
    'Produit reçu par le vendeur',
    'Remboursement confirmé par le vendeur',
    'Demande refusée',
  ],
  es: [
    'Solicitud enviada',
    'Solicitud aceptada',
    'El vendedor recibió el producto',
    'El vendedor confirmó el reembolso',
    'Solicitud rechazada',
  ],
  it: [
    'Richiesta inviata',
    'Richiesta accettata',
    'Merce ricevuta dal venditore',
    'Rimborso confermato dal venditore',
    'Richiesta respinta',
  ],
  pt: [
    'Pedido enviado ao vendedor',
    'Pedido aceite pelo vendedor',
    'Artigo recebido pelo vendedor',
    'Reembolso confirmado pelo vendedor',
    'Pedido recusado pelo vendedor',
  ],
  lv: [
    'Pieteikums iesniegts',
    'Pieteikums pieņemts',
    'Pārdevējs saņēma preci',
    'Pārdevējs apstiprināja naudas atmaksu',
    'Pieteikums noraidīts',
  ],
  et: [
    'Taotlus esitatud',
    'Taotlus vastu võetud',
    'Müüja sai kauba kätte',
    'Müüja kinnitas tagasimakse',
    'Taotlus tagasi lükatud',
  ],
  cs: [
    'Žádost odeslána',
    'Žádost přijata',
    'Prodejce převzal zboží',
    'Prodejce potvrdil vrácení peněz',
    'Žádost zamítnuta',
  ],
  sk: [
    'Žiadosť odoslaná',
    'Žiadosť prijatá',
    'Predajca prevzal tovar',
    'Predajca potvrdil vrátenie peňazí',
    'Žiadosť zamietnutá',
  ],
  nl: [
    'Verzoek ingediend',
    'Verzoek geaccepteerd',
    'Product ontvangen door verkoper',
    'Verkoper heeft terugbetaling bevestigd',
    'Verzoek afgewezen',
  ],
  ro: [
    'Cerere trimisă',
    'Cerere acceptată',
    'Vânzătorul a primit produsul',
    'Vânzătorul a confirmat rambursarea',
    'Cerere respinsă',
  ],
  bg: [
    'Заявката е подадена',
    'Заявката е приета',
    'Продавачът получи стоката',
    'Продавачът потвърди възстановяването на сумата',
    'Заявката е отхвърлена',
  ],
  hr: [
    'Zahtjev poslan',
    'Zahtjev prihvaćen',
    'Prodavatelj je primio robu',
    'Prodavatelj je potvrdio povrat novca',
    'Zahtjev odbijen',
  ],
  sl: [
    'Zahtevek oddan',
    'Zahtevek sprejet',
    'Prodajalec je prejel blago',
    'Prodajalec je potrdil vračilo denarja',
    'Zahtevek zavrnjen',
  ],
  da: [
    'Anmodning indsendt',
    'Anmodning godkendt',
    'Sælger har modtaget varen',
    'Sælger har bekræftet tilbagebetaling',
    'Anmodning afvist',
  ],
  sv: [
    'Begäran skickad',
    'Begäran godkänd',
    'Säljaren har tagit emot varan',
    'Säljaren har bekräftat återbetalningen',
    'Begäran avvisad',
  ],
  fi: [
    'Pyyntö lähetetty',
    'Pyyntö hyväksytty',
    'Myyjä vastaanotti tuotteen',
    'Myyjä vahvisti hyvityksen',
    'Pyyntö hylätty',
  ],
  el: [
    'Το αίτημα υποβλήθηκε',
    'Το αίτημα έγινε δεκτό',
    'Ο πωλητής παρέλαβε το προϊόν',
    'Ο πωλητής επιβεβαίωσε την επιστροφή χρημάτων',
    'Το αίτημα απορρίφθηκε',
  ],
  hu: [
    'Kérelem benyújtva',
    'Kérelem elfogadva',
    'Az eladó átvette az árut',
    'Az eladó megerősítette a visszatérítést',
    'Kérelem elutasítva',
  ],
};

export async function queueReturnMail(
  tx: Prisma.TransactionClient,
  order: ShopOrder & {
    location: Pick<Location, 'email' | 'defaultLocale' | 'name' | 'organizationId' | 'timezone'>;
  },
  claim: ShopReturn,
) {
  const index = statuses.indexOf(claim.status);
  const salon = order.location;
  await queueSalonMail(tx, order.id, salon, subjects[salon.defaultLocale][index]!);
  if (!order.email) return;
  const subject = subjects[order.locale][index]!;
  const refund =
    claim.refundDate &&
    claim.refundGrosze &&
    [
      (claim.refundGrosze / 100).toFixed(2),
      order.currency,
      claim.refundDate.toISOString().slice(0, 10),
    ].join(' ');
  const text = [salon.name, subject, order.id, claim.rejectionReason, refund]
    .filter(Boolean)
    .join('\n');
  await tx.shopOrderMail.create({
    data: { orderId: order.id, recipient: order.email, locale: order.locale, subject, text },
  });
}
