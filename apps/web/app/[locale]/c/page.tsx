import { ClientVisits } from '@/components/client/ClientVisits';
import { deleteAccountWords } from '@/lib/i18n/deleteAccount';
import type { Locale } from '@/lib/i18n/languages';

export default async function ClientVisitsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <ClientVisits deleteLabel={deleteAccountWords[locale as Locale].link} />;
}
