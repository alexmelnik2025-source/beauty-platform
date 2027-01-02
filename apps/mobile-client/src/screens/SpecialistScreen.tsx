import { Fragment, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import {
  ApiError,
  specialistUrl,
  type ClientApi,
  type Locale,
  type PublicLocation,
  type SpecialistPage,
} from '../api';
import type { BookingPreset } from '../booking';
import { WEB_URL } from '../config';
import { errorText } from '../errors';
import { useFavoriteSpecialists } from '../favoriteSpecialists';
import { formatDay, formatPrice, ratingText } from '../format';
import { fill, type Dictionary } from '../i18n';
import { searchWords } from '../locales/searchWords';
import { dayText, skillNames } from '../offers';
import { durationText, specialtyText } from '../salon';
import { StaffPortfolio } from '../SalonPhotos';
import { shareMessage, shareSalon } from '../share';
import { BrandContext, themedStyles, useBranded } from '../theme';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { clockText } from '../us';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { favoriteFailure } from './FavoritesView';
import { Heart, Picture } from './search/parts';
import { ServiceCard } from './ServiceCard';
import { shareTools } from './shareTools';
import { SpecialistReviews } from './SpecialistReviews';
import { specialistWords } from './specialistWords';
import { useLargeText } from './useLargeText';

type Time = SpecialistPage['times'][number];
type Props = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  slug: string;
  /** The end of the specialist's link, or their id. */
  who: string;
  name: string;
  signedIn: boolean;
  onBack: () => void;
  onBook: (slug: string, salonName: string, preset: BookingPreset) => void;
  onOpenSalon: (slug: string, name: string) => void;
};

/**
 * A specialist's own page: who they are, their works, prices, nearest free times and reviews.
 * Their link and QR code lead here. Whoever left the salon keeps a page that names the others.
 */
export function SpecialistScreen(props: Props) {
  const { api, t, locale, slug, who } = props;
  const [page, setPage] = useState<SpecialistPage | null>(null);
  // The salon's colour and its tax rule; the page is whole without them.
  const [salon, setSalon] = useState<PublicLocation | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const styles = useBranded(sheet, salon?.brandColor);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const options = { locale, signal, refresh: attempt > 0 };
    setPage(null);
    setError(null);
    void Promise.all([
      withNetworkTimeout(api.specialist(slug, who, options)),
      withNetworkTimeout(api.salon(slug, options)).catch(() => null),
    ])
      .then(([found, place]) => {
        if (signal.aborted) return;
        if (
          !found?.staffId ||
          !found.name ||
          !found.salon?.slug ||
          !Array.isArray(found.times) ||
          !Array.isArray(found.others)
        )
          throw new ApiError(502, 'Incomplete specialist response');
        setSalon(place);
        setPage(found);
      })
      .catch((reason: unknown) => {
        if (!signal.aborted) setError(reason);
      });
    return () => controller.abort();
  }, [api, slug, who, locale, attempt]);

  if (!page)
    return (
      <View style={styles.wait}>
        <View style={styles.top}>
          <Button kind="link" label={t.salon.back} onPress={props.onBack} />
        </View>
        {props.name ? <Heading>{props.name}</Heading> : null}
        {error ? (
          <>
            <ErrorText>{errorText(error, t)}</ErrorText>
            {error instanceof ApiError && error.status === 404 ? (
              <Button
                label={specialistWords[locale].seeSalon}
                onPress={() => props.onOpenSalon(slug, '')}
              />
            ) : (
              <Button
                kind="secondary"
                label={t.retry}
                onPress={() => setAttempt((value) => value + 1)}
              />
            )}
          </>
        ) : (
          <ActivityIndicator
            accessibilityLabel={props.name || t.loading}
            style={{ marginTop: 24 }}
            color={colors.ink}
          />
        )}
      </View>
    );
  return (
    <BrandContext.Provider value={salon?.brandColor ?? null}>
      {page.bookable && page.profile ? (
        <Profile {...props} page={page} profile={page.profile} salon={salon} />
      ) : (
        <Gone {...props} page={page} salon={salon} />
      )}
    </BrandContext.Provider>
  );
}

type Shown = Props & { page: SpecialistPage; salon: PublicLocation | null };

/** Up to three times, each under its day when the day changes. */
function Times(props: {
  page: SpecialistPage;
  times: Time[];
  locale: Locale;
  name: string;
  onPick: (time: Time) => void;
}) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const { page, times, locale } = props;
  const timeZone = page.salon.timezone;
  const days = [...new Set(times.map((time) => time.date))];
  return days.map((date) => {
    const day = dayText(date, {
      words: searchWords[locale],
      locale,
      timeZone,
      today: page.today,
    });
    return (
      <Fragment key={date}>
        <Text style={styles.day}>{day}</Text>
        <View style={styles.times}>
          {times
            .filter((time) => time.date === date)
            .map((time) => {
              const clock = clockText(time.time, locale, timeZone);
              const price = formatPrice(time.priceGrosze, page.salon.currency, locale);
              return (
                <Pressable
                  key={time.start}
                  accessibilityRole="button"
                  accessibilityLabel={[props.name, day, clock, price].join(', ')}
                  onPress={() => props.onPick(time)}
                  style={[styles.time, large && { flexBasis: '100%' }]}
                >
                  <Text style={styles.clock}>{clock}</Text>
                </Pressable>
              );
            })}
        </View>
      </Fragment>
    );
  });
}

const held = (serviceId: string, staffId: string, time: Time): BookingPreset => ({
  serviceId,
  staffId,
  at: {
    start: time.start,
    date: time.date,
    time: time.time,
    staffIds: [staffId],
    discountPercent: time.discountPercent,
  },
  holdForGuest: true,
});

function Profile(props: Shown & { profile: NonNullable<SpecialistPage['profile']> }) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const { api, t, locale, page, profile, salon, signedIn } = props;
  const words = specialistWords[locale];
  const [failure, setFailure] = useState('');
  const [shared, setShared] = useState('');
  const sharing = useRef(false);
  const people = useFavoriteSpecialists(api, signedIn, (e) =>
    setFailure(favoriteFailure(api, e, t)),
  );
  const book = (preset: BookingPreset) => props.onBook(page.salon.slug, page.salon.name, preset);
  const timesFor = profile.services.find((service) => service.id === page.timesFor);
  const rating = ratingText(profile, t.catalog.rating, locale);
  const text = [styles.text, large && { lineHeight: undefined }];
  const skills = skillNames(profile.skills, searchWords[locale]);
  async function share() {
    if (sharing.current) return;
    sharing.current = true;
    try {
      const url = specialistUrl(WEB_URL, locale, page.salon.slug, page);
      const result = await shareSalon(
        shareMessage(t.salon.shareText, `${page.name}, ${page.salon.name}`, url),
        shareTools(),
      );
      setShared(
        result === 'copied'
          ? t.salon.copied
          : result === 'failed'
            ? fill(t.salon.shareFailed, { url })
            : '',
      );
    } finally {
      sharing.current = false;
    }
  }
  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.bar}>
          <Button kind="link" label={t.salon.back} onPress={props.onBack} />
          <View style={styles.icons}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${t.salon.shareHint}: ${page.name}`}
              onPress={() => void share()}
              style={styles.icon}
            >
              <Text aria-hidden allowFontScaling={false} style={styles.sign}>
                ↗
              </Text>
            </Pressable>
            {people.saved ? (
              <Heart
                saved={people.saved.has(page.staffId)}
                name={page.name}
                t={t}
                busy={people.changing === page.staffId}
                onPress={() => {
                  setFailure('');
                  void people.toggle(page.staffId);
                }}
              />
            ) : null}
          </View>
        </View>
        <View style={[styles.who, large && styles.stack]}>
          <Picture url={profile.photoUrl} name={page.name} size={80} round />
          <View style={large ? undefined : { flex: 1, minWidth: 0 }}>
            <Heading>{page.name}</Heading>
            <Text style={styles.muted}>
              {[specialtyText(profile, t.specialty), page.salon.name].filter(Boolean).join(' · ')}
            </Text>
            {rating ? <Text style={styles.strong}>{rating}</Text> : null}
          </View>
        </View>
        {failure ? <ErrorText>{failure}</ErrorText> : null}
        {shared ? (
          <Text role="status" style={styles.muted}>
            {shared}
          </Text>
        ) : null}
        {profile.bio?.trim() ? <Text style={text}>{profile.bio.trim()}</Text> : null}
        {skills.length ? <Text style={styles.muted}>{skills.join(' · ')}</Text> : null}
        {profile.languages.length ? (
          <Text style={styles.muted}>
            {t.salon.staffSpeaks}: {profile.languages.map((code) => t.spoken[code]).join(', ')}
          </Text>
        ) : null}
        {timesFor ? (
          <Card>
            <Text role="heading" aria-level={2} style={styles.muted}>
              {words.nearest} · {timesFor.name}
            </Text>
            {page.times.length ? (
              <Times
                page={page}
                times={page.times}
                locale={locale}
                name={page.name}
                onPick={(time) => book(held(timesFor.id, page.staffId, time))}
              />
            ) : (
              <Text style={styles.strong}>
                {fill(words.noTimes, {
                  date: formatDay(page.timesCheckedUntil, locale, page.salon.timezone),
                })}
              </Text>
            )}
          </Card>
        ) : null}
        <StaffPortfolio staff={{ displayName: page.name, portfolio: profile.works }} t={t.salon} />
        {profile.services.length ? (
          <View style={{ gap: 8 }}>
            <Text role="heading" aria-level={2} style={styles.title}>
              {t.salon.services}
            </Text>
            {profile.services.map((service) => (
              <ServiceCard
                key={service.id}
                service={{
                  ...service,
                  categoryId: null,
                  wishPhotos: false,
                  // Their own price and time, not the salon's range.
                  priceFromGrosze: service.priceGrosze,
                  priceToGrosze: service.priceGrosze,
                  durationFromMinutes: service.durationMinutes,
                  durationToMinutes: service.durationMinutes,
                }}
                currency={page.salon.currency}
                locale={locale}
                t={t}
                taxed={salon?.plusTax?.services}
                exact
                onPress={() => book({ serviceId: service.id, staffId: page.staffId })}
              />
            ))}
          </View>
        ) : null}
        <SpecialistReviews
          api={api}
          t={t}
          locale={locale}
          slug={page.salon.slug}
          staffId={page.staffId}
        />
      </ScrollView>
      <View style={styles.footer}>
        <Button
          label={t.salon.book}
          a11yLabel={`${t.salon.book}: ${page.name}`}
          onPress={() => book({ staffId: page.staffId })}
        />
      </View>
    </View>
  );
}

/** "Nazar już tu nie przyjmuje": the others with their nearest times, and the way to the salon. */
function Gone(props: Shown) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const { t, locale, page } = props;
  const words = specialistWords[locale];
  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.top}>
          <Button kind="link" label={t.salon.back} onPress={props.onBack} />
        </View>
        <Heading>{fill(words.gone, { name: page.name })}</Heading>
        {page.others.length ? (
          <Text style={styles.muted}>{fill(words.goneLead, { salon: page.salon.name })}</Text>
        ) : null}
        {page.others.map((other) => {
          const rating = ratingText(other, t.catalog.rating, locale);
          return (
            <Card key={other.staffId}>
              <View style={[styles.who, large && styles.stack]}>
                <Picture url={other.photoUrl} name={other.name} size={44} round />
                <View style={large ? undefined : { flex: 1, minWidth: 0 }}>
                  <Text style={styles.strong}>{other.name}</Text>
                  {rating ? <Text style={styles.muted}>{rating}</Text> : null}
                  <Text style={styles.muted}>
                    {[
                      other.service.name,
                      formatPrice(other.service.priceGrosze, page.salon.currency, locale),
                      durationText(other.service.durationMinutes, t.units),
                    ].join(' · ')}
                  </Text>
                </View>
              </View>
              <Times
                page={page}
                times={other.times}
                locale={locale}
                name={other.name}
                onPick={(time) =>
                  props.onBook(
                    page.salon.slug,
                    page.salon.name,
                    held(other.service.id, other.staffId, time),
                  )
                }
              />
            </Card>
          );
        })}
      </ScrollView>
      <View style={styles.footer}>
        <Button
          label={words.seeSalon}
          onPress={() => props.onOpenSalon(page.salon.slug, page.salon.name)}
        />
      </View>
    </View>
  );
}

const sheet = themedStyles(() => ({
  wait: { padding: 20, gap: 12 },
  content: { padding: 16, gap: 14 },
  top: { flexDirection: 'row', marginLeft: -8 },
  bar: { flexDirection: 'row', justifyContent: 'space-between', marginLeft: -8 },
  icons: { flexDirection: 'row' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  sign: { color: colors.ink, fontSize: 22 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stack: { flexDirection: 'column', alignItems: 'flex-start' },
  text: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  muted: { color: colors.muted, fontSize: 14 },
  strong: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  title: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  day: { color: colors.ink, fontSize: 14, fontWeight: '600', marginTop: 6 },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  time: {
    flexGrow: 1,
    flexBasis: 76,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  clock: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  footer: {
    backgroundColor: colors.card,
    borderTopColor: colors.line,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
}));
