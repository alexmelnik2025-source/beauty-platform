import { HttpStatus } from '@nestjs/common';
import { AppException } from '../common/app-exception';
import type { Locale, Prisma } from '../generated/prisma/client';

/** Said to a person whose screen showed the sum without the sales tax; the apps show it as it is. */
export const SALES_TAX_ADDED: Record<Locale, string> = {
  pl: 'Kwota zawiera teraz podatek od sprzedaży. Odśwież stronę lub zaktualizuj aplikację i spróbuj ponownie.',
  uk: 'Тепер до суми додано податок з продажу. Оновіть сторінку або застосунок і спробуйте ще раз.',
  ru: 'Теперь к сумме добавлен налог с продаж. Обновите страницу или приложение и попробуйте снова.',
  en: 'The amount now includes sales tax. Refresh the page or update the app and try again.',
  tr: 'Tutara artık satış vergisi dahil. Sayfayı yenileyin veya uygulamayı güncelleyip tekrar deneyin.',
  sq: 'Shuma tani përfshin tatimin mbi shitjen. Rifreskoni faqen ose përditësoni aplikacionin dhe provoni përsëri.',
  lt: 'Į sumą dabar įskaičiuotas pardavimo mokestis. Atnaujinkite puslapį arba programėlę ir bandykite dar kartą.',
  de: 'Der Betrag enthält jetzt die Verkaufssteuer. Laden Sie die Seite neu oder aktualisieren Sie die App und versuchen Sie es noch einmal.',
  fr: 'Le montant comprend désormais la taxe de vente. Actualisez la page ou mettez l’application à jour, puis réessayez.',
  es: 'El importe incluye ahora el impuesto sobre las ventas. Recargue la página o actualice la aplicación e inténtelo de nuevo.',
  it: 'L’importo ora comprende l’imposta sulle vendite. Ricarichi la pagina o aggiorni l’app e riprovi.',
  pt: 'O valor inclui agora o imposto sobre as vendas. Recarregue a página ou atualize a aplicação e tente novamente.',
  lv: 'Summā tagad iekļauts pārdošanas nodoklis. Atsvaidziniet lapu vai atjauniniet lietotni un mēģiniet vēlreiz.',
  et: 'Summa sisaldab nüüd müügimaksu. Värskendage lehte või uuendage rakendust ja proovige uuesti.',
  cs: 'Částka nyní zahrnuje daň z prodeje. Obnovte stránku nebo aktualizujte aplikaci a zkuste to znovu.',
  sk: 'Suma teraz zahŕňa daň z predaja. Obnovte stránku alebo aktualizujte aplikáciu a skúste to znova.',
  nl: 'Het bedrag is nu inclusief omzetbelasting. Vernieuw de pagina of werk de app bij en probeer het opnieuw.',
  ro: 'Suma include acum taxa pe vânzări. Reîncărcați pagina sau actualizați aplicația și încercați din nou.',
  bg: 'Сумата вече включва данък върху продажбите. Презаредете страницата или обновете приложението и опитайте отново.',
  hr: 'Iznos sada uključuje porez na promet. Osvježite stranicu ili ažurirajte aplikaciju i pokušajte ponovno.',
  sl: 'Znesek zdaj vključuje prometni davek. Osvežite stran ali posodobite aplikacijo in poskusite znova.',
  da: 'Beløbet omfatter nu salgsafgift. Genindlæs siden eller opdater appen, og prøv igen.',
  sv: 'Beloppet innehåller nu försäljningsskatt. Ladda om sidan eller uppdatera appen och försök igen.',
  fi: 'Summa sisältää nyt myyntiveron. Päivitä sivu tai sovellus ja yritä uudelleen.',
  el: 'Το ποσό περιλαμβάνει πλέον φόρο πωλήσεων. Ανανεώστε τη σελίδα ή ενημερώστε την εφαρμογή και δοκιμάστε ξανά.',
  hu: 'Az összeg most már tartalmazza a forgalmi adót. Frissítse az oldalt vagy az alkalmazást, és próbálja újra.',
};

/**
 * Money is taken only for a sum the person has seen. A request without a sum comes from an app that
 * does not know the sales tax: while there is some, nothing is written.
 */
export async function refuseUnseenTax(
  db: Pick<Prisma.TransactionClient, 'user'>,
  userId: string,
  taxGrosze: number,
  seenGrosze: number | undefined,
): Promise<void> {
  if (taxGrosze <= 0 || seenGrosze !== undefined) return;
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { locale: true },
  });
  throw new AppException(HttpStatus.CONFLICT, 'SALES_TAX_ADDED', SALES_TAX_ADDED[user.locale]);
}
