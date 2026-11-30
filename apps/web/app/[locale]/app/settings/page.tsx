'use client';

import { SettingsHub } from '@/components/settings/SettingsHub';

/** «Mój salon» → «Dane salonu»: address, photos, languages, terms and privacy (owner 28.11.2026). */
export default function SettingsPage() {
  return <SettingsHub kind="salon" />;
}
