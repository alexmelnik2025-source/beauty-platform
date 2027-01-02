import type { Metadata, Viewport } from 'next';
import { Michroma, Oswald } from 'next/font/google';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { isLocale, LOCALES } from '@/lib/i18n/languages';
import { LanguageProvider } from '@/lib/i18n/LanguageProvider';
import '../globals.css';

// Display face of the GESTALT brand (headings, wordmark, clock numerals).
// It has no Cyrillic letters: Ukrainian and Russian headings fall back to the body face.
const display = Michroma({
  weight: '400',
  subsets: ['latin'],
  variable: '--font-display',
  display: 'swap',
});

// Owner 30.11–01.12.2026: the cabinet menu's «Mój salon» / «Mój sklep» captions in a condensed face
// that has Polish, Ukrainian and Russian letters alike (Anton had no Cyrillic: UA/RU looked different).
const shelf = Oswald({
  weight: ['500', '700'],
  subsets: ['latin', 'latin-ext', 'cyrillic'],
  variable: '--font-shelf',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'GESTALT', template: '%s · GESTALT' },
  robots: { index: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#ffffff',
};

// Serve the full 404 HTML for unknown languages even when JavaScript is disabled.
export const dynamicParams = false;

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <html lang={locale} className={`${display.variable} ${shelf.variable}`}>
      <body>
        <LanguageProvider locale={locale}>{children}</LanguageProvider>
      </body>
    </html>
  );
}
