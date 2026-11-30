'use client';

import { SettingsHub } from '@/components/settings/SettingsHub';

/**
 * «Mój salon» → «Rezerwacje online» (owner 28.11.2026): the booking link, times and reminders,
 * wishes and drinks, "Pora na kolejną wizytę", link and QR. "Ochrona przed odwołaniami" is the
 * next tab.
 */
export default function OnlineBookingPage() {
  return <SettingsHub kind="booking" />;
}
