import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ArtistPage } from '@/components/artist/ArtistPage';
import { artistPage, carriedQuery, type PageQuery } from '@/lib/artist';
import { artistView } from '@/lib/artist-data';
import { SalonWords } from '@/lib/i18n';
import { isLocale } from '@/lib/i18n/languages';
import { smartAppBannerContent, storeLinksFromEnv } from '@/lib/install-banner';
import { artistJsonLd, artistMetadata, jsonForScript, siteUrl } from '@/lib/seo';

type Params = Promise<{ locale: string; slug: string; who: string }>;

/** The name, photo and words of the specialist for search engines and for a shared link. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, slug, who } = await params;
  const view = isLocale(locale) ? await artistView(slug, who) : null;
  if (!isLocale(locale) || !view) return { robots: { index: false } };
  const { salon, staffId } = view.page;
  const banner = smartAppBannerContent(
    storeLinksFromEnv(),
    `${siteUrl()}/${locale}/b/${salon.slug}?staff=${staffId}`,
  );
  return {
    ...artistMetadata(view.page, locale),
    ...(banner ? { other: { 'apple-itunes-app': banner } } : {}),
  };
}

/** A specialist's public page: /{locale}/b/{salon}/{specialist}. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<PageQuery>;
}) {
  const { locale, slug, who } = await params;
  const view = isLocale(locale) ? await artistView(slug, who) : null;
  if (!isLocale(locale) || !view) notFound();
  const carried = carriedQuery(await searchParams).toString();
  const path = artistPage(view.page.salon.slug, view.page);
  // An earlier end of the link or an id: one address for one person.
  if (path !== `b/${slug}/${who}`) {
    redirect(`/${locale}/${path}${carried ? `?${carried}` : ''}`);
  }
  const data = artistJsonLd(view.page, locale);
  return (
    <>
      {data ? (
        <script
          type="application/ld+json"
          // Escaped JSON (no "<"): nobody's own text can end the script tag.
          dangerouslySetInnerHTML={{ __html: jsonForScript(data) }}
        />
      ) : null}
      <SalonWords timeZone={view.page.salon.timezone}>
        <ArtistPage view={view} carried={carried} stores={storeLinksFromEnv()} />
      </SalonWords>
    </>
  );
}
