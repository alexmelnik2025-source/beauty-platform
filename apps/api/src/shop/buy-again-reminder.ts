import { formatPrice, LOCALE_TAGS } from '../booking/booking-templates';
import { rhythm } from '../booking/customers.service';
import { BUY_AGAIN, earliestMarketing } from '../booking/marketing-limit';
import { DAY_MS, REBOOK_WINDOW_DAYS, unsubscribeToken } from '../booking/rebook-reminder';
import type { AppConfig } from '../config/config';
import { type Locale, Prisma } from '../generated/prisma/client';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { enabledMarkets } from './country-settings';
import { words as picksWords } from './master-picks-mail';
import { availableOffers, pickupWhere } from './offer-visibility';

/**
 * N65 "Kup ponownie": from the third purchase of the same product in a salon, when the client's own
 * usual break between the purchases is over, they get one message with today's price. Nothing is
 * ordered by itself. It is advertising: the client's marketing consent, the salon's hours and one
 * such message in 30 days (`marketing-limit.ts`) apply, and it goes only from a salon that already
 * works by these rules. The client's own switch is `Person.buyAgainReminders`.
 */
export type BuyAgainPayload = { customerId: string; locationId: string; productId: string };

/** Waiting for its turn under the 30-day limit, a message may be this late. */
const LATE_DAYS = 30 + REBOOK_WINDOW_DAYS;

/** Every purchase of the salon's clients that was not returned: orders and sales at the salon. */
const purchases = (locationId: string) => Prisma.sql`
  SELECT lower(coalesce(p.email, o.email)) AS email, i.product_id,
    coalesce(o.delivered_at, o.created_at) AS at
  FROM shop_order_item i
  JOIN shop_order o ON o.id = i.order_id
  LEFT JOIN person p ON p.id = o.person_id
  WHERE o.location_id = ${locationId}::uuid AND o.status = 'delivered'
    AND NOT EXISTS (
      SELECT 1 FROM shop_return_item ri JOIN shop_return r ON r.id = ri.return_id
      WHERE ri.order_item_id = i.id AND r.status <> 'rejected'
    )
  UNION ALL
  SELECT lower(c.email), s.product_id, s.created_at
  FROM product_sale s
  LEFT JOIN appointment a ON a.id = s.appointment_id
  LEFT JOIN counter_sale cs ON cs.id = s.counter_sale_id
  JOIN customer c ON c.id = coalesce(a.customer_id, cs.customer_id)
  WHERE s.location_id = ${locationId}::uuid AND c.anonymized_at IS NULL
    AND (a.status = 'completed' OR (cs.id IS NOT NULL AND cs.cancelled_at IS NULL))`;

/** What can still be said to this client about this product now; null = nothing. */
export async function buyAgainCandidate(
  db: PrismaService,
  { customerId, locationId, productId }: BuyAgainPayload,
  now: Date,
) {
  const [customer, location] = await Promise.all([
    db.customer.findUnique({ where: { id: customerId } }),
    db.location.findUnique({ where: { id: locationId } }),
  ]);
  if (!customer?.email || customer.anonymizedAt) return null;
  if (!location?.marketingRules || location.organizationId !== customer.organizationId) return null;
  const [consent, person] = await Promise.all([
    db.consentRecord.findFirst({
      where: { customerId, type: 'marketing' },
      orderBy: [{ createdAt: 'desc' }, { granted: 'asc' }],
      select: { granted: true },
    }),
    db.person.findUnique({
      where: { email: customer.email },
      select: { buyAgainReminders: true },
    }),
  ]);
  if (!consent?.granted || person?.buyAgainReminders === false) return null;
  const bought = await db.$queryRaw<{ at: Date }[]>`
    SELECT at FROM (${purchases(locationId)}) b
    WHERE b.email = ${customer.email.toLowerCase()} AND b.product_id = ${productId}::uuid
    ORDER BY at`;
  const days = rhythm(bought.map((b) => b.at));
  if (days === null) return null;
  const last = bought.at(-1)!.at;
  const dueAt = new Date(last.getTime() + days * DAY_MS);
  if (now < dueAt || now.getTime() >= dueAt.getTime() + LATE_DAYS * DAY_MS) return null;
  const market = (await enabledMarkets(db)).find((m) => m.countryCode === location.country);
  if (!market) return null;
  const [product] = await availableOffers(
    db,
    market,
    await db.product.findMany({
      where: { AND: [pickupWhere(market), { id: productId, locationId }] },
      select: { id: true, name: true, priceGrosze: true, currency: true, stockQuantity: true },
    }),
  );
  return product ? { customer, location, product, days, last, dueAt } : null;
}

export async function queueBuyAgain(db: PrismaService, now: Date): Promise<number> {
  const locations = await db.location.findMany({
    where: { marketingRules: true },
    orderBy: { id: 'asc' },
  });
  let queued = 0;
  for (const location of locations) {
    const regular = await db.$queryRaw<{ customerId: string; productId: string }[]>`
      SELECT c.id AS "customerId", b.product_id AS "productId"
      FROM (${purchases(location.id)}) b
      JOIN customer c ON lower(c.email) = b.email
        AND c.organization_id = ${location.organizationId}::uuid AND c.anonymized_at IS NULL
      WHERE b.product_id IS NOT NULL
      GROUP BY c.id, b.product_id
      HAVING count(*) >= 3 AND max(b.at) <= ${new Date(now.getTime() - DAY_MS)}
        AND max(b.at) > ${new Date(now.getTime() - (366 + REBOOK_WINDOW_DAYS) * DAY_MS)}
      ORDER BY max(b.at), b.product_id, c.id`;
    for (const pair of regular) {
      const payload = { ...pair, locationId: location.id };
      const found = await buyAgainCandidate(db, payload, now);
      // Like the other messages: queued within a week after its day, or not at all.
      if (!found || now.getTime() >= found.dueAt.getTime() + REBOOK_WINDOW_DAYS * DAY_MS) continue;
      const { count } = await db.notificationOutbox.createMany({
        skipDuplicates: true,
        data: {
          type: BUY_AGAIN,
          dedupeKey: [BUY_AGAIN, pair.customerId, pair.productId, found.last.getTime()].join(':'),
          payload,
          nextAttemptAt: await earliestMarketing(db, pair.customerId, location, now),
        },
      });
      queued += count;
    }
  }
  return queued;
}

/** [subject, body, link] */
const WORDS: Record<Locale, readonly [string, string, string]> = {
  pl: [
    '{product}: kupić ponownie?',
    'Zwykła przerwa między Twoimi zakupami: {every}. Dzisiejsza cena: {price}. Niczego nie zamawiamy za Ciebie.',
    'Zobacz w salonie',
  ],
  en: [
    '{product}: buy again?',
    'Your usual time between purchases: {every}. Today’s price: {price}. We never order anything for you.',
    'See it at the salon',
  ],
  uk: [
    '{product}: купити знову?',
    'Ваша звична перерва між покупками: {every}. Ціна сьогодні: {price}. Ми нічого не замовляємо за вас.',
    'Переглянути в салоні',
  ],
  ru: [
    '{product}: купить снова?',
    'Ваш обычный перерыв между покупками: {every}. Цена сегодня: {price}. Мы ничего не заказываем за вас.',
    'Посмотреть в салоне',
  ],
  tr: [
    '{product}: tekrar satın alınsın mı?',
    'Satın almalarınız arasındaki olağan süre: {every}. Bugünkü fiyat: {price}. Sizin adınıza hiçbir şey sipariş etmeyiz.',
    'Salonda görüntüle',
  ],
  sq: [
    '{product}: ta blini përsëri?',
    'Koha juaj e zakonshme mes blerjeve: {every}. Çmimi sot: {price}. Ne nuk porosisim asgjë në emrin tuaj.',
    'Shihni te salloni',
  ],
  lt: [
    '{product}: pirkti vėl?',
    'Jūsų įprastas laikas tarp pirkinių: {every}. Šiandienos kaina: {price}. Mes nieko neužsakome už jus.',
    'Žiūrėti salone',
  ],
  de: [
    '{product}: erneut kaufen?',
    'Ihr üblicher Abstand zwischen den Käufen: {every}. Heutiger Preis: {price}. Wir bestellen nichts für Sie.',
    'Im Salon ansehen',
  ],
  fr: [
    '{product}\u00a0: racheter\u00a0?',
    'Votre intervalle habituel entre deux achats\u00a0: {every}. Prix du jour\u00a0: {price}. Nous ne commandons rien à votre place.',
    'Voir au salon',
  ],
  es: [
    '{product}: ¿comprar otra vez?',
    'Su intervalo habitual entre compras: {every}. Precio de hoy: {price}. No pedimos nada por usted.',
    'Ver en el salón',
  ],
  it: [
    '{product}: acquistare di nuovo?',
    'Il Suo intervallo abituale tra gli acquisti: {every}. Prezzo di oggi: {price}. Non ordiniamo nulla al posto Suo.',
    'Vedi nel salone',
  ],
  pt: [
    '{product}: comprar novamente?',
    'O seu intervalo habitual entre compras: {every}. Preço de hoje: {price}. Não encomendamos nada por si.',
    'Ver no salão',
  ],
  lv: [
    '{product}: pirkt vēlreiz?',
    'Jūsu parastais laiks starp pirkumiem: {every}. Šodienas cena: {price}. Mēs neko nepasūtām jūsu vietā.',
    'Skatīt salonā',
  ],
  et: [
    '{product}: kas osta uuesti?',
    'Teie tavaline aeg ostude vahel: {every}. Tänane hind: {price}. Me ei telli midagi teie eest.',
    'Vaata salongis',
  ],
  cs: [
    '{product}: koupit znovu?',
    'Vaše obvyklá doba mezi nákupy: {every}. Dnešní cena: {price}. Nic za vás neobjednáváme.',
    'Zobrazit v salonu',
  ],
  sk: [
    '{product}: kúpiť znova?',
    'Váš zvyčajný čas medzi nákupmi: {every}. Dnešná cena: {price}. Nič za vás neobjednávame.',
    'Pozrieť v salóne',
  ],
  nl: [
    '{product}: opnieuw kopen?',
    'Je gebruikelijke tijd tussen aankopen: {every}. Prijs vandaag: {price}. Wij bestellen niets voor je.',
    'Bekijk bij de salon',
  ],
  ro: [
    '{product}: cumpărați din nou?',
    'Intervalul dvs. obișnuit între cumpărături: {every}. Prețul de azi: {price}. Nu comandăm nimic în locul dvs.',
    'Vezi la salon',
  ],
  bg: [
    '{product}: да купите отново?',
    'Обичайното ви време между покупките: {every}. Цена днес: {price}. Не поръчваме нищо вместо вас.',
    'Вижте в салона',
  ],
  hr: [
    '{product}: kupiti ponovno?',
    'Vaš uobičajeni razmak između kupnji: {every}. Današnja cijena: {price}. Ništa ne naručujemo umjesto vas.',
    'Pogledajte u salonu',
  ],
  sl: [
    '{product}: kupiti znova?',
    'Vaš običajni čas med nakupi: {every}. Današnja cena: {price}. Ničesar ne naročamo namesto vas.',
    'Oglejte si v salonu',
  ],
  da: [
    '{product}: køb igen?',
    'Din sædvanlige tid mellem køb: {every}. Prisen i dag: {price}. Vi bestiller ikke noget for dig.',
    'Se hos salonen',
  ],
  sv: [
    '{product}: köpa igen?',
    'Din vanliga tid mellan köpen: {every}. Dagens pris: {price}. Vi beställer ingenting åt dig.',
    'Visa hos salongen',
  ],
  fi: [
    '{product}: ostetaanko uudelleen?',
    'Tavallinen aika ostojesi välillä: {every}. Hinta tänään: {price}. Emme tilaa mitään puolestasi.',
    'Katso salongissa',
  ],
  el: [
    '{product}: αγορά ξανά;',
    'Ο συνηθισμένος χρόνος ανάμεσα στις αγορές σας: {every}. Σημερινή τιμή: {price}. Δεν παραγγέλνουμε τίποτα για λογαριασμό σας.',
    'Δείτε το στο σαλόνι',
  ],
  hu: [
    '{product}: megveszi újra?',
    'A vásárlásai közötti szokásos idő: {every}. Mai ár: {price}. Semmit sem rendelünk Ön helyett.',
    'Megtekintés a szalonnál',
  ],
};

export function renderBuyAgain(
  locale: Locale,
  input: { product: string; days: number; price: string; link: string; unsubscribeLink: string },
) {
  const [subject, body, link] = WORDS[locale];
  const weeks = input.days >= 14;
  const every = new Intl.NumberFormat(LOCALE_TAGS[locale], {
    style: 'unit',
    unit: weeks ? 'week' : 'day',
    unitDisplay: 'long',
  }).format(weeks ? Math.round(input.days / 7) : input.days);
  const text = body.replace('{every}', () => every).replace('{price}', () => input.price);
  return {
    subject: subject.replace('{product}', () => input.product),
    text: `${text}\n\n${link}: ${input.link}\n\n—\n${picksWords[locale][2]}: ${input.unsubscribeLink}`,
  };
}

/** The email as it is now; null = it should no longer go. */
export async function buyAgainMail(
  db: PrismaService,
  config: Pick<AppConfig, 'APP_WEB_URL' | 'JWT_ACCESS_SECRET'>,
  payload: BuyAgainPayload,
  now = new Date(),
): Promise<MailMessage[] | null> {
  const found = await buyAgainCandidate(db, payload, now);
  if (!found) return null;
  const { customer, location, product, days } = found;
  const web = `${config.APP_WEB_URL}/${customer.locale}`;
  return [
    {
      to: customer.email!,
      lang: customer.locale,
      senderName: location.name,
      ...(location.email ? { replyTo: location.email } : {}),
      ...renderBuyAgain(customer.locale, {
        product: product.name,
        days,
        price: formatPrice(product.priceGrosze, product.currency!, customer.locale),
        link: `${web}/b/${location.slug}`,
        unsubscribeLink: `${web}/u/${encodeURIComponent(
          unsubscribeToken(config.JWT_ACCESS_SECRET, customer.id),
        )}`,
      }),
    },
  ];
}
