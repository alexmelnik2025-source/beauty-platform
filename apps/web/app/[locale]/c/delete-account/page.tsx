import type { Metadata } from 'next';
import { DeleteAccount } from '@/components/client/DeleteAccount';
import { deleteAccountWords } from '@/lib/i18n/deleteAccount';
import type { Locale } from '@/lib/i18n/languages';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return { title: deleteAccountWords[locale as Locale].link };
}

/**
 * The public link for deleting an account without the app (Google Play asks for one): it signs the
 * client in first when needed.
 */
export default async function DeleteAccountPage({ params }: Props) {
  const { locale } = await params;
  return <DeleteAccount words={deleteAccountWords[locale as Locale]} />;
}
