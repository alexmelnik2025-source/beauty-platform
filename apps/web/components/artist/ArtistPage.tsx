'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { artistPage, bookingHref, lengthText, ownOffer } from '@/lib/artist';
import type { Artist, ArtistView, GoneView, NearestTimes } from '@/lib/artist';
import { brandStyle } from '@/lib/brand';
import { fill, plural, useI18n } from '@/lib/i18n';
import { hasStoreApp, type StoreLinks } from '@/lib/install-banner';
import { formatRating } from '@/lib/location';
import { addDays, formatDay, formatServicePrice } from '@/lib/time';
import { clockText, salonTag } from '@/lib/us';
import { SalonGallery } from '../booking/SalonGallery';
import { SalonReviews } from '../reviews/SalonReviews';
import { useSpecialtyText } from '../Specialties';
import { initials, LanguageSwitch } from '../ui';
import styles from './ArtistPage.module.css';
import { OpenInApp } from './OpenInApp';

/**
 * A specialist's own page (owner 02.01.2027, sheets 2 and 6): who they are, their works, the
 * nearest times and their services with their own prices. Every button leads into the salon's usual
 * booking with what was chosen here. Made on the server: it reads the same without JavaScript.
 */
export function ArtistPage({
  view,
  carried,
  stores,
}: {
  view: ArtistView | GoneView;
  /** Where the visitor came from (utm_…), for "Skąd przyszli" of the salon. */
  carried: string;
  stores: StoreLinks;
}) {
  return (
    <div className={styles.page} style={brandStyle(view.salon.brandColor)}>
      {view.kind === 'artist' ? (
        <Specialist view={view} carried={carried} stores={stores} />
      ) : (
        <Gone view={view} carried={carried} />
      )}
    </div>
  );
}

function Specialist({
  view,
  carried,
  stores,
}: {
  view: ArtistView;
  carried: string;
  stores: StoreLinks;
}) {
  const { t, locale } = useI18n();
  const specialtyText = useSpecialtyText();
  const { salon, artist, services, nearest } = view;
  const tag = salonTag(locale, salon.timezone);
  const specialty = specialtyText(artist.specialties, artist.customSpecialty);
  const rating = formatRating(artist, tag);
  const only = services.length === 1 ? services[0] : undefined;
  const book = (serviceId?: string) =>
    bookingHref(locale, salon.slug, { staffId: artist.id, serviceId }, carried);
  return (
    <>
      <main className={styles.main}>
        <header className={styles.head}>
          <Photo artist={artist} large />
          <div className={styles.who}>
            <h1>{artist.displayName}</h1>
            <p className={styles.muted}>
              {specialty ? `${specialty} · ` : null}
              <Link href={`/${locale}/b/${salon.slug}`}>{salon.name}</Link>
            </p>
            {rating ? <Rating value={rating} count={artist.reviewCount} long /> : null}
          </div>
        </header>
        {artist.bio?.trim() ? <p className={styles.about}>{artist.bio}</p> : null}
        {artist.languages.length ? (
          <p className={styles.speaks}>
            {fill(t.artist.speaks, {
              languages: artist.languages.map((code) => t.languages.names[code]).join(', '),
            })}
          </p>
        ) : null}
        {artist.portfolio?.length ? (
          <section className={styles.works}>
            <h2 className="visually-hidden">{t.artist.works}</h2>
            <SalonGallery title={t.artist.works} photos={artist.portfolio} />
          </section>
        ) : null}
        {nearest ? (
          <section className={styles.card} data-testid="artist-times">
            <h2 className={styles.caption}>
              {t.artist.nearest} · {nearest.service.name}
              <DayNote nearest={nearest} today={view.today} tag={tag} />
            </h2>
            <Times nearest={nearest} view={view} artist={artist} carried={carried} tag={tag} />
          </section>
        ) : nearest === null && services.length ? (
          <p className={styles.card}>{t.booking.nearestNone}</p>
        ) : null}
        {services.length ? (
          <section className={styles.card}>
            <h2 className="visually-hidden">{t.nav.services}</h2>
            <ul className={styles.services}>
              {services.map((service) => {
                const offer = ownOffer(artist, service);
                return (
                  <li key={service.id}>
                    <div>
                      <h3>{service.name}</h3>
                      <p className={styles.muted}>
                        {formatServicePrice(offer.priceGrosze, salon.currency, tag)} ·{' '}
                        {lengthText(offer.durationMinutes, tag)}
                      </p>
                    </div>
                    <Link
                      className={styles.pick}
                      href={book(service.id)}
                      rel="nofollow"
                      aria-label={fill(t.booking.bookRowLabel, { names: service.name })}
                    >
                      {t.booking.bookRow}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {rating ? (
          <section className={styles.reviews}>
            <h2 className="visually-hidden">{t.nav.reviews}</h2>
            <SalonReviews slug={salon.slug} timeZone={salon.timezone} only={artist} />
          </section>
        ) : null}
        {hasStoreApp(stores) ? (
          <OpenInApp
            place={{ slug: salon.slug, salonName: salon.name, staffId: artist.id }}
            stores={stores}
          />
        ) : null}
      </main>
      <Language carried={carried} />
      <Bar href={book(only?.id)}>{t.booking.bookVisit}</Bar>
    </>
  );
}

function Gone({ view, carried }: { view: GoneView; carried: string }) {
  const { t, locale } = useI18n();
  const { salon, artist: left, others } = view;
  const tag = salonTag(locale, salon.timezone);
  return (
    <>
      <main className={`${styles.main} ${styles.gone}`}>
        <h1>{fill(t.artist.gone, { name: left.displayName })}</h1>
        {others.length ? (
          <p className={styles.muted}>{fill(t.artist.goneLead, { salon: salon.name })}</p>
        ) : null}
        {others.length ? (
          <ul className={styles.others}>
            {others.map(({ artist, service, nearest }) => {
              const rating = formatRating(artist, tag);
              const offer = service && ownOffer(artist, service);
              return (
                <li key={artist.id} className={styles.card}>
                  <div className={styles.other}>
                    <Photo artist={artist} />
                    <div className={styles.who}>
                      <h2>
                        <Link
                          href={`/${locale}/${artistPage(salon.slug, artist)}${carried ? `?${carried}` : ''}`}
                        >
                          {artist.displayName}
                        </Link>
                      </h2>
                      {rating ? <Rating value={rating} count={artist.reviewCount} /> : null}
                    </div>
                    {offer ? (
                      <p className={styles.offer}>
                        <strong>
                          {formatServicePrice(offer.priceGrosze, salon.currency, tag)}
                        </strong>
                        <span className={styles.muted}>
                          {lengthText(offer.durationMinutes, tag)}
                        </span>
                      </p>
                    ) : null}
                  </div>
                  {service ? (
                    <p className={styles.caption}>
                      {service.name}
                      {nearest ? <DayNote nearest={nearest} today={view.today} tag={tag} /> : null}
                    </p>
                  ) : null}
                  {nearest ? (
                    <Times
                      nearest={nearest}
                      view={view}
                      artist={artist}
                      carried={carried}
                      tag={tag}
                      codeOf={left.id}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </main>
      <Language carried={carried} />
      <Bar href={`/${locale}/b/${salon.slug}${carried ? `?${carried}` : ''}`}>
        {t.artist.seeSalon}
      </Bar>
    </>
  );
}

function Photo({ artist, large = false }: { artist: Artist; large?: boolean }) {
  return (
    <span className={large ? styles.photoLarge : styles.photo} aria-hidden="true">
      {artist.photoUrl ? (
        <img
          src={artist.photoUrl}
          alt=""
          decoding="async"
          loading={large ? 'eager' : 'lazy'}
          fetchPriority={large ? 'high' : 'auto'}
        />
      ) : (
        initials(artist.displayName)
      )}
    </span>
  );
}

function Rating({ value, count, long = false }: { value: string; count: number; long?: boolean }) {
  const { t, locale } = useI18n();
  const reviews = fill(plural(locale, count, t.artist.reviews), { n: String(count) });
  return (
    <p className={styles.rating}>
      <span aria-hidden="true">
        ★ <strong>{value}</strong> <span className={styles.muted}>({long ? reviews : count})</span>
      </span>
      <span className="visually-hidden">{`${t.reviews.rating}: ${value} (${reviews})`}</span>
    </p>
  );
}

/** " · jutro", " · wt., 5 sty": only when the nearest times are not today's. */
function DayNote({ nearest, today, tag }: { nearest: NearestTimes; today: string; tag: string }) {
  const { t } = useI18n();
  if (nearest.date === today) return null;
  return (
    <>
      {' · '}
      <strong>
        {nearest.date === addDays(today, 1)
          ? t.profile.tomorrow
          : formatDay(nearest.date, tag, { short: true })}
      </strong>
    </>
  );
}

function Times({
  nearest,
  view,
  artist,
  carried,
  tag,
  codeOf,
}: {
  nearest: NearestTimes;
  view: ArtistView | GoneView;
  artist: Artist;
  carried: string;
  tag: string;
  codeOf?: string;
}) {
  const { t, locale } = useI18n();
  return (
    <ul className={styles.times}>
      {nearest.times.map(({ start, time, discountPercent }) => {
        const clock = clockText(time, tag);
        return (
          <li key={start}>
            <Link
              rel="nofollow"
              href={bookingHref(
                locale,
                view.salon.slug,
                { staffId: artist.id, serviceId: nearest.service.id, start, codeOf },
                carried,
              )}
              // Said as a whole: "Umów: Nazar, Strzyżenie krótkie, sobota, 2 stycznia, 17:15".
              aria-label={fill(t.booking.bookRowLabel, {
                names: [
                  artist.displayName,
                  nearest.service.name,
                  formatDay(nearest.date, tag),
                  clock,
                  ...(discountPercent ? [`−${discountPercent}%`] : []),
                ].join(', '),
              })}
            >
              {clock}
              {discountPercent ? <span className="time-deal">−{discountPercent}%</span> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Language({ carried }: { carried: string }) {
  return (
    <footer className={styles.language}>
      <LanguageSwitch query={carried ? `?${carried}` : ''} />
    </footer>
  );
}

/** The main button, always at hand at the bottom of the screen. */
function Bar({ href, children }: { href: string; children: ReactNode }) {
  return (
    <div className={styles.bar}>
      <Link className="btn btn--block" href={href} rel="nofollow">
        {children}
      </Link>
    </div>
  );
}
