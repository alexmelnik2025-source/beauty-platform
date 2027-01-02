import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { BookingFlow } from '@/components/booking/BookingFlow';
import { artistPage, carriedQuery, opensArtistPage, type PageQuery } from '@/lib/artist';
import { artistView } from '@/lib/artist-data';
import { friendCode } from '@/lib/friend-code';
import { SalonWords } from '@/lib/i18n';
import { isLocale } from '@/lib/i18n/languages';
import { promoWords } from '@/lib/i18n/promoWords';
import { smartAppBannerContent, storeLinksFromEnv } from '@/lib/install-banner';
import {
  jsonForScript,
  publicRating,
  publicSalon,
  salonJsonLd,
  salonMetadata,
  siteUrl,
} from '@/lib/seo';

type Params = Promise<{ locale: string; slug: string }>;

/** Title, description, link preview and language versions of the salon (task 130). */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale)) return {};
  const salon = await publicSalon(slug);
  if (!salon) return { robots: { index: false } };
  // Task Q2: the booking page can install "My visits" (the browser's install prompt needs a
  // manifest on the page); Safari shows its own App Store banner once the app has an id.
  const smartBanner = smartAppBannerContent(
    storeLinksFromEnv(),
    `${siteUrl()}/${locale}/b/${salon.slug}`,
  );
  return {
    ...salonMetadata(salon, locale),
    manifest: `/manifests/visits-${locale}.webmanifest`,
    ...(smartBanner ? { other: { 'apple-itunes-app': smartBanner } } : {}),
  };
}

export default async function BookingPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<PageQuery>;
}) {
  const { locale, slug } = await params;
  // A specialist's own link or printed QR code: their page first. When the salon does not know
  // them, the usual booking opens, as before.
  const query = await searchParams;
  const staffId = opensArtistPage(query);
  const view =
    staffId && isLocale(locale) ? await artistView(slug, staffId).catch(() => null) : null;
  if (view) {
    const carried = carriedQuery(query).toString();
    const path = artistPage(view.page.salon.slug, view.page);
    redirect(`/${locale}/${path}${carried ? `?${carried}` : ''}`);
  }
  const [salon, rating] = isLocale(locale)
    ? await Promise.all([publicSalon(slug), publicRating(slug)])
    : [null, null];
  // "Refer a friend": the code of a friend's link goes to the promo code field by itself.
  const friend = typeof query.ref === 'string' ? friendCode(query.ref) : '';
  return (
    <>
      {salon && isLocale(locale) ? (
        <script
          type="application/ld+json"
          // Escaped JSON (no "<"): the salon's own texts cannot end the script tag.
          dangerouslySetInnerHTML={{ __html: jsonForScript(salonJsonLd(salon, locale, rating)) }}
        />
      ) : null}
      <SalonWords timeZone={salon?.timezone}>
        <BookingFlow
          slug={slug}
          stores={storeLinksFromEnv()}
          friendLink={
            friend && isLocale(locale) ? { code: friend, words: promoWords[locale] } : undefined
          }
        />
      </SalonWords>
    </>
  );
}
