import { unsubscribeToken } from '../booking/rebook-reminder';
import type { AppConfig } from '../config/config';
import type { Prisma } from '../generated/prisma/client';
import type { MailMessage } from '../mail/mail.service';
import { currentPicks, mayNotify, pickContext } from './master-picks';

export const words = {
  pl: ['Polecane po wizycie', 'Zobacz propozycje', 'Wypisz się'],
  en: ['Recommended after your visit', 'View picks', 'Unsubscribe'],
  uk: ['Рекомендації після візиту', 'Переглянути добірку', 'Відписатися'],
  ru: ['Рекомендации после визита', 'Открыть подборку', 'Отписаться'],
  tr: ['Ziyaret sonrası öneriler', 'Önerileri gör', 'Abonelikten çık'],
  sq: ['Rekomandime pas vizitës', 'Shiko rekomandimet', 'Çregjistrohu'],
  lt: ['Rekomendacijos po vizito', 'Žiūrėti rekomendacijas', 'Atsisakyti laiškų'],
  de: ['Empfehlungen nach Ihrem Termin', 'Empfehlungen ansehen', 'Abbestellen'],
  fr: ['Conseillé après votre rendez-vous', 'Voir la sélection\u00a0', 'Se désabonner\u00a0'],
  es: ['Recomendado después de su cita', 'Ver recomendaciones', 'Darse de baja'],
  it: ['Consigliati dopo l’appuntamento', 'Vedi i consigli', 'Annulla l’iscrizione'],
  pt: ['Recomendado após a sua visita', 'Ver sugestões', 'Cancelar a subscrição'],
  lv: ['Ieteikumi pēc vizītes', 'Skatīt ieteikumus', 'Atteikties'],
  et: ['Soovitused pärast visiiti', 'Vaata soovitusi', 'Loobu sõnumitest'],
  cs: ['Doporučeno po návštěvě', 'Zobrazit doporučení', 'Odhlásit se'],
  sk: ['Odporúčané po návšteve', 'Pozrieť odporúčania', 'Odhlásiť odber'],
  nl: ['Aanbevolen na je afspraak', 'Aanbevelingen bekijken', 'Afmelden'],
  ro: ['Recomandări după programare', 'Vezi recomandările', 'Dezabonare'],
  bg: ['Препоръчано след посещението', 'Вижте предложенията', 'Отписване'],
  hr: ['Preporuke nakon termina', 'Pogledaj preporuke', 'Odjavi se'],
  sl: ['Priporočila po vašem terminu', 'Oglejte si priporočila', 'Odjava'],
  da: ['Anbefalet efter dit besøg', 'Se anbefalinger', 'Afmeld'],
  sv: ['Tips efter ditt besök', 'Se förslagen', 'Avregistrera dig'],
  fi: ['Suositukset käyntisi jälkeen', 'Katso suositukset', 'Peru viestit'],
  el: ['Προτάσεις μετά το ραντεβού σας', 'Δείτε τις προτάσεις', 'Διαγραφή από τη λίστα'],
  hu: ['Ajánlataink a látogatása után', 'Ajánlatok megtekintése', 'Leiratkozás'],
} as const;

export async function masterPicksMail(
  db: Prisma.TransactionClient,
  config: AppConfig,
  id: string,
): Promise<MailMessage[] | null> {
  const ctx = await pickContext(db, { id, recommendation: { isNot: null } });
  if (!ctx || !(await mayNotify(db, ctx)) || !(await currentPicks(db, ctx)).length) return null;
  const { locale, location, staff } = ctx.visit;
  const [subject, view, unsubscribe] = words[locale];
  const base = config.APP_WEB_URL + '/' + locale;
  const token = unsubscribeToken(config.JWT_ACCESS_SECRET, ctx.customerId);
  return [
    {
      to: ctx.email,
      senderName: location.name,
      lang: locale,
      subject,
      text: `${subject} · ${staff.displayName}\n\n${view}: ${base}/c/${id}\n\n${unsubscribe}: ${base}/u/${encodeURIComponent(token)}`,
    },
  ];
}
