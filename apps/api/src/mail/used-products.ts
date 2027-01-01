import { generateToken, hashToken } from '../common/crypto';
import type { Locale } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { productListDeclined } from '../visit-summary/visit-summary';
import type { MailMessage } from './mail.service';

const words = {
  pl: [
    (count: number) => (count === 1 ? '— użyty produkt' : '— użyte produkty'),
    'Kup',
    'Odłóż na następną wizytę',
  ],
  en: ['used', 'Buy', 'Set aside for your next visit'],
  uk: [
    (count: number) => (count === 1 ? '— використаний засіб' : '— використані засоби'),
    'Купити',
    'Відкласти на наступний візит',
  ],
  ru: [
    (count: number) => (count === 1 ? '— использованное средство' : '— использованные средства'),
    'Купить',
    'Отложить до следующего визита',
  ],
  tr: ['kullandı', 'Satın al', 'Sonraki ziyaret için ayır'],
  sq: ['përdori', 'Bli', 'Rezervo për vizitën tjetër'],
  lt: ['naudojo', 'Pirkti', 'Atidėti kitam vizitui'],
  de: ['hat verwendet', 'Kaufen', 'Für den nächsten Termin zurücklegen'],
  fr: ['a utilisé\u00a0', 'Acheter\u00a0', 'Mettre de côté pour le prochain rendez-vous\u00a0'],
  es: ['ha usado', 'Comprar', 'Reservar para la próxima cita'],
  it: ['ha usato', 'Acquista', 'Metti da parte per il prossimo appuntamento'],
  pt: ['usou', 'Comprar', 'Reservar para a próxima marcação'],
} as const satisfies Record<
  Locale,
  readonly [string | ((count: number) => string), string, string]
>;

export async function addUsedProducts(
  db: PrismaService,
  web: string,
  appointmentId: string,
  mail: MailMessage,
) {
  const visit = await db.appointment.findUniqueOrThrow({
    where: { id: appointmentId },
    select: {
      endAt: true,
      customer: { select: { locale: true, email: true } },
      staff: { select: { displayName: true } },
      usedProducts: {
        select: { product: { select: { name: true } } },
        orderBy: { productId: 'asc' },
      },
    },
  });
  if (!visit.usedProducts.length || !visit.customer) return;
  // The client turned off the list of used products in their account (owner 08.12.2026).
  if (await productListDeclined(db, visit.customer.email)) return;
  const locale = visit.customer.locale;
  const token = generateToken();
  await db.appointmentAccessToken.create({
    data: {
      appointmentId,
      tokenHash: hashToken(token),
      expiresAt: new Date(visit.endAt.getTime() + 30 * 86400_000),
    },
  });
  const url = `${web}/${locale}/m/${token}#used-products-title`;
  const [label, buy, reserve] = words[locale];
  const used = typeof label === 'string' ? label : label(visit.usedProducts.length);
  const actions = [buy, reserve].map((label) => ({ label, url }));
  mail.text +=
    '\n\n' +
    [
      `${visit.staff.displayName} ${used}: ${visit.usedProducts.map((p) => p.product.name).join(', ')}`,
      ...actions.map((a) => `${a.label}:\n${a.url}`),
    ].join('\n\n');
  mail.actions = actions;
}
