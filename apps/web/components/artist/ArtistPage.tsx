'use client';

import Link from 'next/link';
import { useMemo, type ReactNode } from 'react';
import { artistPage, bookingHref, lengthText } from '@/lib/artist';
import type { ArtistView, FreeTime } from '@/lib/artist';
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
  view: ArtistView;
  /** Where the visitor came from (utm_…), for "Skąd przyszli" of the salon. */
  carried: string;
  stores: StoreLinks;
}) {
  return (
    <div className={styles.page} style={brandStyle(view.brandColor)}>
      {view.page.profile ? (
        <Specialist
          page={view.page}
          profile={view.page.profile}
          carried={carried}
          stores={stores}
        />
      ) : (
        <Gone page={view.page} carried={carried} />
      )}
    </div>
  );
}

type Page = ArtistView['page'];

function Specialist({
  page,
  profile,
  carried,
  stores,
}: {
  page: Page;
  profile: NonNullable<Page['profile']>;
  carried: string;
  stores: StoreLinks;
}) {
  const { t, locale } = useI18n();
  const specialtyText = useSpecialtyText();
  const { salon, staffId, name, times } = page;
  const { services } = profile;
  const timesFor = services.find((s) => s.id === page.timesFor);
  const tag = salonTag(locale, salon.timezone);
  const specialty = specialtyText(profile.specialties, profile.customSpecialty);
  const rating = formatRating(profile, tag);
  const reviewsOf = useMemo(
    () => ({ id: staffId, rating: profile.rating, reviewCount: profile.reviewCount }),
    [staffId, profile],
  );
  const only = services.length === 1 ? services[0] : undefined;
  const book = (serviceId?: string) =>
    bookingHref(locale, salon.slug, { staffId, serviceId }, carried);
  return (
    <>
      <main className={styles.main}>
        <header className={styles.head}>
          <Photo name={name} url={profile.photoUrl} large />
          <div className={styles.who}>
            <h1>{name}</h1>
            <p className={styles.muted}>
              {specialty ? `${specialty} · ` : null}
              <Link href={`/${locale}/b/${salon.slug}`}>{salon.name}</Link>
            </p>
            {rating ? <Rating value={rating} count={profile.reviewCount} long /> : null}
          </div>
        </header>
        {profile.bio?.trim() ? <p className={styles.about}>{profile.bio}</p> : null}
        {profile.languages.length ? (
          <p className={styles.speaks}>
            {fill(t.artist.speaks, {
              languages: profile.languages.map((code) => t.languages.names[code]).join(', '),
            })}
          </p>
        ) : null}
        {profile.works.length ? (
          <section className={styles.works}>
            <h2 className="visually-hidden">{t.artist.works}</h2>
            <SalonGallery title={t.artist.works} photos={profile.works} />
          </section>
        ) : null}
        {timesFor && times.length ? (
          <section className={styles.card} data-testid="artist-times">
            <h2 className={styles.caption}>
              {t.artist.nearest} · {timesFor.name}
              <DayNote times={times} today={page.today} tag={tag} />
            </h2>
            <Times
              times={times}
              page={page}
              who={{ staffId, name, service: timesFor }}
              carried={carried}
            />
          </section>
        ) : timesFor ? (
          <p className={`${styles.card} ${styles.caption}`}>
            {timesFor.name}:{' '}
            {fill(t.artist.noTimes, { date: formatDay(page.timesCheckedUntil, tag) })}
          </p>
        ) : null}
        {services.length ? (
          <section className={styles.card}>
            <h2 className="visually-hidden">{t.nav.services}</h2>
            <ul className={styles.services}>
              {services.map((service) => (
                <li key={service.id}>
                  <div>
                    <h3>{service.name}</h3>
                    <p className={styles.muted}>
                      {formatServicePrice(service.priceGrosze, salon.currency, tag)} ·{' '}
                      {lengthText(service.durationMinutes, tag)}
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
              ))}
            </ul>
          </section>
        ) : null}
        {rating ? (
          <section className={styles.reviews}>
            <h2 className="visually-hidden">{t.nav.reviews}</h2>
            <SalonReviews slug={salon.slug} timeZone={salon.timezone} only={reviewsOf} />
          </section>
        ) : null}
        {hasStoreApp(stores) ? (
          <OpenInApp place={{ slug: salon.slug, salonName: salon.name, staffId }} stores={stores} />
        ) : null}
      </main>
      <Language carried={carried} />
      <Bar href={book(only?.id)}>{t.booking.bookVisit}</Bar>
    </>
  );
}

function Gone({ page, carried }: { page: Page; carried: string }) {
  const { t, locale } = useI18n();
  const { salon, others } = page;
  const tag = salonTag(locale, salon.timezone);
  return (
    <>
      <main className={`${styles.main} ${styles.gone}`}>
        <h1>{fill(t.artist.gone, { name: page.name })}</h1>
        {others.length ? (
          <p className={styles.muted}>{fill(t.artist.goneLead, { salon: salon.name })}</p>
        ) : null}
        {others.length ? (
          <ul className={styles.others}>
            {others.map((other) => {
              const rating = formatRating(other, tag);
              const { service, times } = other;
              return (
                <li key={other.staffId} className={styles.card}>
                  <div className={styles.other}>
                    <Photo name={other.name} url={other.photoUrl} />
                    <div className={styles.who}>
                      <h2>
                        <Link
                          href={`/${locale}/${artistPage(salon.slug, other)}${carried ? `?${carried}` : ''}`}
                        >
                          {other.name}
                        </Link>
                      </h2>
                      {rating ? <Rating value={rating} count={other.reviewCount} /> : null}
                    </div>
                    <p className={styles.offer}>
                      <strong>
                        {formatServicePrice(service.priceGrosze, salon.currency, tag)}
                      </strong>
                      <span className={styles.muted}>
                        {lengthText(service.durationMinutes, tag)}
                      </span>
                    </p>
                  </div>
                  <p className={styles.caption}>
                    {service.name}
                    <DayNote times={times} today={page.today} tag={tag} />
                  </p>
                  {times.length ? (
                    <Times
                      times={times}
                      page={page}
                      who={other}
                      carried={carried}
                      codeOf={page.staffId}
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

function Photo({
  name,
  url,
  large = false,
}: {
  name: string;
  url: string | null;
  large?: boolean;
}) {
  return (
    <span className={large ? styles.photoLarge : styles.photo} aria-hidden="true">
      {url ? (
        <img
          src={url}
          alt=""
          decoding="async"
          loading={large ? 'eager' : 'lazy'}
          fetchPriority={large ? 'high' : 'auto'}
        />
      ) : (
        initials(name)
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

/** "jutro", "wt., 5 sty"; null for today. */
function useDayText(today: string, tag: string) {
  const { t } = useI18n();
  return (date: string) =>
    date === today
      ? null
      : date === addDays(today, 1)
        ? t.profile.tomorrow
        : formatDay(date, tag, { short: true });
}

const sameDay = (times: FreeTime[]) => times.every((time) => time.date === times[0]?.date);

/** " · jutro" after the name of the service: the day of all the times, unless it is today. */
function DayNote({ times, today, tag }: { times: FreeTime[]; today: string; tag: string }) {
  const dayText = useDayText(today, tag);
  const day = times[0] && sameDay(times) ? dayText(times[0].date) : null;
  return day ? (
    <>
      {' · '}
      <strong>{day}</strong>
    </>
  ) : null;
}

function Times({
  times,
  page,
  who,
  carried,
  codeOf,
}: {
  times: FreeTime[];
  page: Page;
  who: { staffId: string; name: string; service: { id: string; name: string } };
  carried: string;
  codeOf?: string;
}) {
  const { t, locale } = useI18n();
  const { salon, today } = page;
  const tag = salonTag(locale, salon.timezone);
  const dayText = useDayText(today, tag);
  const oneDay = sameDay(times);
  return (
    <ul className={styles.times}>
      {times.map(({ start, date, time, discountPercent }) => {
        const clock = clockText(time, tag);
        const day = oneDay ? null : (dayText(date) ?? t.common.today);
        return (
          <li key={start}>
            <Link
              rel="nofollow"
              href={bookingHref(
                locale,
                salon.slug,
                { staffId: who.staffId, serviceId: who.service.id, start, codeOf },
                carried,
              )}
              // Said as a whole: "Umów: Nazar, Strzyżenie krótkie, sobota, 2 stycznia, 17:15".
              aria-label={fill(t.booking.bookRowLabel, {
                names: [
                  who.name,
                  who.service.name,
                  formatDay(date, tag),
                  clock,
                  ...(discountPercent ? [`−${discountPercent}%`] : []),
                ].join(', '),
              })}
            >
              {day ? <small className={styles.day}>{day}</small> : null}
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
