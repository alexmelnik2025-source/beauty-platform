import type { Metadata } from 'next';
import { artistPage, artistSummary, type ArtistView, type GoneView } from './artist';
import { DICTIONARIES, fill, LOCALE_TAGS, LOCALES, type Locale } from './i18n/locales';
import type { PublicLocation, PublicReviews } from './types';

/**
 * Search engines (task 130). Public pages (the salon catalogue and each salon's booking page)
 * carry a title, a description, link previews, language versions and data for Google. They are
 * indexed only when the server says so (PUBLIC_INDEXING=1, switched on by the owner at launch);
 * the salon dashboard, "My visits" and visit links are never indexed.
 */

/** Read at request time, so that one Docker image works with indexing both on and off. */
export function indexingEnabled(): boolean {
  return process.env.PUBLIC_INDEXING === '1';
}

/** The public address of the web app, without a trailing slash. */
export function siteUrl(): string {
  return (process.env.APP_WEB_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
}

/** Where the server side of the web app reaches the API (the browser goes through /v1). */
function apiUrl(): string {
  return (process.env.API_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
}

export function robots(): Metadata['robots'] {
  return indexingEnabled() ? { index: true, follow: true } : { index: false, follow: false };
}

/** The same page in every language: canonical address and hreflang links. */
export function languageVersions(locale: Locale, path: string): Metadata['alternates'] {
  const base = siteUrl();
  const languages: Record<string, string> = {};
  for (const l of LOCALES) languages[LOCALE_TAGS[l]] = `${base}/${l}${path}`;
  languages['x-default'] = `${base}/pl${path}`;
  return { canonical: `${base}/${locale}${path}`, languages };
}

/** The salon as the booking page shows it, or null when it is not open for online booking. */
export async function publicSalon(slug: string): Promise<PublicLocation | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  try {
    const res = await fetch(`${apiUrl()}/v1/public/locations/${slug}`, {
      next: { revalidate: 300 },
    });
    return res.ok ? ((await res.json()) as PublicLocation) : null;
  } catch {
    return null;
  }
}

/**
 * Task 410: the salon's stars for search engines — the average and the number of its reviews;
 * null while it does not collect reviews or has none (as on the page).
 */
export async function publicRating(
  slug: string,
): Promise<{ average: number; count: number } | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  try {
    const res = await fetch(`${apiUrl()}/v1/public/locations/${slug}/reviews`, {
      next: { revalidate: 300 },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as PublicReviews;
    return body.enabled && body.count > 0 && body.average !== null
      ? { average: body.average, count: body.count }
      : null;
  } catch {
    return null;
  }
}

/** Every salon of the catalogue (online booking on), for the sitemap. */
export async function publicSalonSlugs(): Promise<string[]> {
  const slugs: string[] = [];
  try {
    for (let page = 1; page <= 200; page++) {
      const res = await fetch(`${apiUrl()}/v1/public/locations?page=${page}&pageSize=50`, {
        cache: 'no-store',
      });
      if (!res.ok) break;
      const body = (await res.json()) as { items: { slug: string }[]; pageCount: number };
      slugs.push(...body.items.map((i) => i.slug));
      if (page >= body.pageCount) break;
    }
  } catch {
    // The sitemap still lists the catalogue when the API cannot be reached.
  }
  return slugs;
}

export function salonMetadata(salon: PublicLocation, locale: Locale): Metadata {
  const t = DICTIONARIES[locale].seo;
  const { state } = salon;
  // "Austin, TX" in the USA.
  const city = state ? `${salon.city}, ${state}` : salon.city;
  const values = { name: salon.name, city, address: salon.addressLine };
  const description = salon.description?.trim()
    ? salon.description.trim().replace(/\s+/g, ' ').slice(0, 300)
    : fill(t.salonDescription, values);
  const title = fill(t.salonTitle, values);
  const photo = salon.photos[0];
  return {
    // The whole title: the salon's name, not "… · VIBNI".
    title: { absolute: title },
    description,
    robots: robots(),
    alternates: languageVersions(locale, `/b/${salon.slug}`),
    openGraph: {
      type: 'website',
      title,
      description,
      url: `${siteUrl()}/${locale}/b/${salon.slug}`,
      siteName: salon.name,
      locale: LOCALE_TAGS[locale].replace('-', '_'),
      ...(photo ? { images: [{ url: `${siteUrl()}${photo.url}` }] } : {}),
    },
  };
}

const specialtyOf = (artist: PublicLocation['staff'][number], locale: Locale) =>
  [
    ...artist.specialties.map((code) => DICTIONARIES[locale].specialties.names[code]),
    ...(artist.customSpecialty ? [artist.customSpecialty] : []),
  ].join(', ');

/** A specialist's page: in a shared link their name, what they do and their photo. */
export function artistMetadata(view: ArtistView | GoneView, locale: Locale): Metadata {
  const t = DICTIONARIES[locale];
  const { salon } = view;
  if (view.kind === 'gone') {
    // Not for search engines: this specialist is not here any more.
    return {
      title: { absolute: fill(t.artist.gone, { name: view.artist.displayName }) },
      description: fill(t.artist.goneLead, { salon: salon.name }),
      robots: { index: false, follow: true },
    };
  }
  const { artist } = view;
  const {
    title,
    description: own,
    image,
  } = artistSummary(salon, artist, specialtyOf(artist, locale));
  const description =
    own ?? fill(t.artist.description, { name: artist.displayName, salon: salon.name });
  const path = artistPage(salon.slug, artist);
  const images = image ? [{ url: `${siteUrl()}${image}`, alt: artist.displayName }] : [];
  return {
    title: { absolute: title },
    description,
    robots: robots(),
    alternates: languageVersions(locale, `/${path}`),
    openGraph: {
      type: 'profile',
      title,
      description,
      url: `${siteUrl()}/${locale}/${path}`,
      siteName: salon.name,
      locale: LOCALE_TAGS[locale].replace('-', '_'),
      images,
    },
    twitter: { card: 'summary', title, description, images },
  };
}

/** schema.org data of a specialist: who they are, where they work, what can be booked. */
export function artistJsonLd(view: ArtistView, locale: Locale): Record<string, unknown> {
  const { salon, artist } = view;
  const url = `${siteUrl()}/${locale}/${artistPage(salon.slug, artist)}`;
  const specialty = specialtyOf(artist, locale);
  const { image } = artistSummary(salon, artist, specialty);
  return {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    url,
    mainEntity: {
      '@type': 'Person',
      name: artist.displayName,
      url,
      ...(specialty ? { jobTitle: specialty } : {}),
      ...(artist.bio?.trim() ? { description: artist.bio.trim() } : {}),
      ...(image ? { image: `${siteUrl()}${image}` } : {}),
      ...(artist.languages.length ? { knowsLanguage: artist.languages } : {}),
      worksFor: {
        '@type': 'BeautySalon',
        '@id': `${siteUrl()}/b/${salon.slug}#salon`,
        name: salon.name,
        url: `${siteUrl()}/${locale}/b/${salon.slug}`,
        address: {
          '@type': 'PostalAddress',
          streetAddress: salon.addressLine,
          addressLocality: salon.city,
          postalCode: salon.postalCode,
          ...(salon.state ? { addressRegion: salon.state, addressCountry: 'US' } : {}),
        },
      },
    },
  };
}

const DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

/** schema.org data of the salon: what Google shows next to the search result. */
export function salonJsonLd(
  salon: PublicLocation,
  locale: Locale,
  rating: { average: number; count: number } | null = null,
): Record<string, unknown> {
  const url = `${siteUrl()}/${locale}/b/${salon.slug}`;
  const { state } = salon;
  const price = (hundredths: number) => (hundredths / 100).toFixed(2);
  return {
    '@context': 'https://schema.org',
    '@type': 'BeautySalon',
    '@id': `${siteUrl()}/b/${salon.slug}#salon`,
    name: salon.name,
    url,
    ...(salon.description?.trim() ? { description: salon.description.trim() } : {}),
    ...(salon.phone ? { telephone: salon.phone } : {}),
    ...(salon.photos.length
      ? { image: salon.photos.slice(0, 5).map((p) => `${siteUrl()}${p.url}`) }
      : {}),
    address: {
      '@type': 'PostalAddress',
      streetAddress: salon.addressLine,
      addressLocality: salon.city,
      postalCode: salon.postalCode,
      ...(state ? { addressRegion: state, addressCountry: 'US' } : {}),
    },
    currenciesAccepted: salon.currency,
    // Task 410: the stars clients gave on the platform (1–5), as on the page.
    ...(rating
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: rating.average,
            reviewCount: rating.count,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
    openingHoursSpecification: salon.openingHours.flatMap((day) =>
      day.intervals.map((i) => ({
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: `https://schema.org/${DAYS[day.weekday - 1]}`,
        opens: i.start,
        closes: i.end,
      })),
    ),
    potentialAction: {
      '@type': 'ReserveAction',
      target: { '@type': 'EntryPoint', urlTemplate: url },
    },
    makesOffer: salon.services.slice(0, 50).map((s) => ({
      '@type': 'Offer',
      itemOffered: { '@type': 'Service', name: s.name },
      priceCurrency: salon.currency,
      ...(s.priceFromGrosze === s.priceToGrosze
        ? { price: price(s.priceFromGrosze) }
        : {
            priceSpecification: {
              '@type': 'PriceSpecification',
              minPrice: price(s.priceFromGrosze),
              maxPrice: price(s.priceToGrosze),
              priceCurrency: salon.currency,
            },
          }),
    })),
  };
}

/** JSON for a <script> tag: "<" escaped so that no text from the salon can close the tag. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
