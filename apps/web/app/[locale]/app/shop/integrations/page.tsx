'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useI18n } from '@/lib/i18n';

/** Task Q4 "Integracje" is now part of «Mój sklep» → «Ustawienia sklepu»; old links lead there. */
export default function ShopIntegrationsPage() {
  const { locale } = useI18n();
  const router = useRouter();
  useEffect(() => {
    router.replace(`/${locale}/app/shop/settings`);
  }, [locale, router]);
  return null;
}
