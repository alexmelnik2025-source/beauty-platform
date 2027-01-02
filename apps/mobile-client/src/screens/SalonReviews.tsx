import { useLargeText } from './useLargeText';
import { useBatchedRows } from './useBatchedRows';
import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError, ClientApi, type Locale, type PublicReviews } from '../api';
import { LOCALE_TAGS, parseInstant } from '../format';
import { API_URL } from '../config';
import { ReportButton } from '../ReportButton';
import { tokenStore } from '../storage';
import { errorText } from '../errors';
import { FormFeedback } from '../FormFeedback';
import { fill, type Dictionary } from '../i18n';
import {
  applyReviewPage,
  changedReviewFilter,
  oneDecimal,
  salonReviewSummary,
  staffChip,
  starChips,
  starText,
  type SalonReview,
} from '../salonReviews';
import { Button, Card, colors, Pressable } from '../ui';
import { withNetworkTimeout } from '../withNetworkTimeout';
import { themedStyles, useBranded, useTheme } from '../theme';

/**
 * Task 212: "Opinie" on the salon page — the average, the specialists' averages as chips (tap —
 * only their reviews), then the reviews: stars, words, with whom, what and when, and the salon's
 * answer under a review. Explain when the salon has disabled reviews.
 * Task 381: "★ 5 (12)" chips — only the reviews with that many stars.
 */
type ReviewsProps = {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  slug: string;
};

// Public reviews are shared across visits to the same salon within this app session.
type CachedReviews = {
  expires: number;
  first: PublicReviews;
  more: Map<string, PublicReviews>;
};
const recent = new Map<string, CachedReviews>();

export const SalonReviews = memo(function SalonReviews(props: ReviewsProps) {
  useTheme();
  return <ReviewsList key={props.slug} {...props} />;
});

function ReviewFilter({
  label,
  description,
  selected,
  onPress,
}: {
  label: string;
  description?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const styles = useBranded(sheet);
  const descriptionId = useId();
  return (
    <Pressable
      role="radio"
      aria-checked={selected}
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      accessibilityHint={description}
      aria-describedby={description ? descriptionId : undefined}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipOn]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{label}</Text>
      {description ? (
        <Text nativeID={descriptionId} style={{ display: 'none' }}>
          {description}
        </Text>
      ) : null}
    </Pressable>
  );
}

// Compare local calendar dates even when a daylight-saving transition changes the day length.
function localDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export const ReviewRow = memo(function ReviewRow({
  review,
  locale,
  t,
  divided,
  api,
}: {
  review: SalonReview;
  locale: Locale;
  t: Dictionary;
  divided: boolean;
  /** N97: with it the review can be reported. */
  api?: ClientApi;
}) {
  useTheme();
  const styles = useBranded(sheet);
  const large = useLargeText();
  const created = new Date(parseInstant(review.createdAt));
  const days = Math.min(0, localDay(created) - localDay(new Date()));
  const when = !Number.isFinite(days)
    ? '—'
    : typeof Intl.RelativeTimeFormat === 'function'
      ? new Intl.RelativeTimeFormat(LOCALE_TAGS[locale], { numeric: 'auto' }).format(days, 'day')
      : created.toLocaleDateString(LOCALE_TAGS[locale]);
  const staff = review.staffName?.trim();
  return (
    <View style={[styles.row, divided && styles.divider]}>
      <Text
        role="img"
        accessible
        style={styles.stars}
        accessibilityLabel={fill(t.review.outOf, { n: String(review.rating) })}
      >
        {starText(review.rating)}
      </Text>
      {review.text?.trim() ? <Text style={styles.text}>{review.text}</Text> : null}
      <View style={[styles.byline, large && { flexDirection: 'column', alignItems: 'flex-start' }]}>
        {staff ? (
          <Text accessible={false} aria-hidden style={styles.initials}>
            {staff
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => Array.from(part)[0])
              .join('')
              .toLocaleUpperCase(locale)}
          </Text>
        ) : null}
        <Text style={[styles.muted, large ? { maxWidth: '100%' } : { flex: 1, minWidth: 0 }]}>
          {[when, review.serviceName?.trim(), staff && fill(t.salon.withStaff, { name: staff })]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      {review.reply?.trim() ? (
        <View
          style={styles.reply}
          accessible
          accessibilityLabel={`${t.salonReviews.salonReply}: ${review.reply}`}
        >
          <Text style={styles.replyTitle}>{t.salonReviews.salonReply}</Text>
          <Text style={styles.text}>{review.reply}</Text>
        </View>
      ) : null}
      {api ? (
        <ReportButton api={api} t={t} locale={locale} about={{ reviewId: review.id }} />
      ) : null}
    </View>
  );
});

const ReviewRows = memo(function ReviewRows({
  items,
  t,
  locale,
  api,
}: {
  items: SalonReview[];
  t: Dictionary;
  locale: Locale;
  api: ClientApi;
}) {
  useTheme();
  return useBatchedRows(items).map((review, i) => (
    <ReviewRow key={review.id} review={review} locale={locale} t={t} divided={i > 0} api={api} />
  ));
});

function isReviewCount(value: number) {
  return Number.isInteger(value) && value >= 0;
}

// Reject incomplete responses before updating the cache or scheduling React state updates.
function checkedPage(page: PublicReviews): PublicReviews {
  if (page?.enabled === false) {
    return {
      enabled: false,
      count: 0,
      average: null,
      stars: [],
      staff: [],
      items: [],
      nextBefore: null,
    };
  }
  if (
    typeof page?.enabled !== 'boolean' ||
    !isReviewCount(page.count) ||
    !(page.average === null || Number.isFinite(page.average)) ||
    !Array.isArray(page.stars) ||
    !page.stars.every(isReviewCount) ||
    !Array.isArray(page.staff) ||
    !page.staff.every(
      (s) =>
        typeof s?.staffId === 'string' &&
        s.staffId.trim() &&
        typeof s.displayName === 'string' &&
        isReviewCount(s.count) &&
        (s.average === null || Number.isFinite(s.average)),
    ) ||
    !Array.isArray(page.items) ||
    !page.items.every(
      (item) =>
        typeof item?.id === 'string' &&
        item.id.trim() &&
        Number.isInteger(item.rating) &&
        item.rating >= 1 &&
        item.rating <= 5 &&
        [item.staffName, item.serviceName, item.text, item.reply].every(
          (value) => value == null || typeof value === 'string',
        ),
    ) ||
    !(page.nextBefore === null || typeof page.nextBefore === 'string')
  ) {
    throw new ApiError(502, 'Incomplete reviews response');
  }
  return page;
}

function sameStaff(a: PublicReviews['staff'], b: PublicReviews['staff']) {
  return (
    a.length === b.length &&
    a.every((staff, index) => {
      const other = b[index];
      return (
        other &&
        staff.staffId === other.staffId &&
        staff.displayName === other.displayName &&
        staff.count === other.count &&
        staff.average === other.average
      );
    })
  );
}

function ReviewsList({ api, t, locale, slug }: ReviewsProps) {
  const styles = useBranded(sheet);
  const large = useLargeText();
  const r = t.salonReviews;
  const [all, setAll] = useState<(PublicReviews & { refreshSummary?: boolean }) | null>(null);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [stars, setStars] = useState<number[]>([]);
  const [{ items, next }, setPage] = useState<{
    items: SalonReview[];
    next: string | null;
    cursors: string[];
  }>({
    items: [],
    next: null,
    cursors: [],
  });
  const [loading, setLoading] = useState<'page' | 'more' | null>('page');
  const reader = useRef<ClientApi | null>(null);
  const active = useRef<{ key: string; before?: string } | null>(null);
  const reads = useRef(new Map<string, Promise<PublicReviews>>());
  const [failure, setFailure] = useState<{
    cause: unknown;
    retry: () => void;
    before?: string;
  } | null>(null);

  const load = useCallback(
    async (who: string | null, withStars: number | null, before?: string, reuse = false) => {
      const client = reader.current;
      const key = JSON.stringify([who, withStars, before]);
      if (!client || active.current?.key === key) return;
      const current = { key, before };
      active.current = current;
      setLoading(before ? 'more' : 'page');
      setFailure(null);
      try {
        const unfiltered = !who && !withStars;
        const first = unfiltered && !before;
        const cache = recent.get(slug);
        const fresh = cache && cache.expires > Date.now() ? cache : undefined;
        const cached =
          unfiltered && before ? fresh?.more.get(before) : reuse ? fresh?.first : undefined;
        let page = cached;
        if (!page) {
          const requests = reads.current;
          let pending = requests.get(key);
          if (!pending) {
            pending = withNetworkTimeout(
              client.salonReviews(slug, {
                ...(who ? { staffId: who } : {}),
                ...(withStars ? { rating: withStars } : {}),
                ...(before ? { before } : {}),
              }),
            )
              .then(checkedPage)
              .finally(() => requests.delete(key));
            requests.set(key, pending);
          }
          page = await pending;
        }
        if (active.current !== current) return;
        // Only staffId scopes the summary. Every response includes all specialists.
        if (!page.enabled || !who) setAll(page);
        else
          setAll((previous) => {
            if (!previous || sameStaff(previous.staff, page.staff)) return previous;
            return { ...previous, staff: page.staff, average: null, refreshSummary: true };
          });

        // A newer summary makes the cached pages unsafe to replay on the next visit.
        const outdated =
          !first &&
          fresh &&
          !cached &&
          ((!who && (page.count !== fresh.first.count || page.average !== fresh.first.average)) ||
            !sameStaff(page.staff, fresh.first.staff));
        if (!page.enabled || (first && !page.items.length) || outdated) recent.delete(slug);
        else if (!cached && first) {
          recent.delete(slug);
          if (recent.size >= 32) recent.delete(recent.keys().next().value!);
          recent.set(slug, { first: page, expires: Date.now() + 5 * 60_000, more: new Map() });
        } else if (!cached && unfiltered && before) {
          fresh?.more.set(before, page);
        }
        setStaffId(who);
        setRating(withStars);
        setStars(page.stars);
        setPage((shown) => ({
          ...applyReviewPage(shown.items, page, before, shown.cursors),
          cursors: before ? [...shown.cursors, before] : [],
        }));
      } catch (e) {
        if (active.current === current) {
          setFailure({
            before,
            cause: e,
            retry: () => void load(who, withStars, before),
          });
        }
      } finally {
        if (active.current === current) {
          active.current = null;
          setLoading(null);
        }
      }
    },
    [slug],
  );

  useEffect(() => {
    const controller = new AbortController();
    reader.current = new ClientApi(API_URL, tokenStore, (url, init) =>
      fetch(url, { ...init, signal: controller.signal }),
    );
    void load(null, null, undefined, true);
    return () => {
      active.current = null;
      reader.current = null;
      reads.current = new Map();
      controller.abort();
    };
  }, [api, load]);

  // A specialist response cannot supply the salon average. Refresh only the
  // summary, without replacing the selected reviews or their pagination.
  useEffect(() => {
    const client = reader.current;
    if (!client || !all?.refreshSummary) return;
    let cancelled = false;
    void withNetworkTimeout(client.salonReviews(slug))
      .then(checkedPage)
      .then(
        (summary) => {
          if (!cancelled) setAll((current) => (current === all ? summary : current));
        },
        () => {
          // Keep the filtered reviews usable without showing an outdated average.
        },
      );
    return () => {
      cancelled = true;
    };
  }, [all, slug]);

  if (all && !all.enabled)
    return (
      <Text role="status" aria-live="polite" style={styles.muted}>
        {r.disabled}
      </Text>
    );
  function selectFilter(choice: Parameters<typeof changedReviewFilter>[1]) {
    const changed = changedReviewFilter({ staffId, rating }, choice);
    if (!changed) {
      // Keep a pagination error and its retry action when reselecting the displayed filter.
      if (!failure?.before) setFailure(null);
      // Keep pagination for the displayed filter. Reselecting it cancels a pending filter change.
      if (active.current && !active.current.before) {
        active.current = null;
        setLoading(null);
      }
      return;
    }
    void load(changed.staffId, changed.rating);
  }

  const emptySalon = all?.count === 0 && items.length === 0;
  const summary = all ? salonReviewSummary(all, t, locale) : null;
  const filters = starChips(stars, rating);
  const ratingLabel = (n: string) => fill(t.review.outOf, { n });
  const reviewCount = (count: number) => `${r.title}: ${count}`;

  return (
    <Card>
      <View style={styles.box} role="region" aria-label={r.title}>
        {!emptySalon && (
          <Text role="heading" aria-level={2} style={styles.section}>
            {r.title}
          </Text>
        )}
        {summary && all?.average != null ? (
          <Text
            accessible
            role="img"
            style={styles.summary}
            accessibilityLabel={`${ratingLabel(oneDecimal(all.average, locale))}, ${reviewCount(all.count)}`}
          >
            {summary}
          </Text>
        ) : null}
        {!emptySalon && all && (all.staff.length > 1 || staffId !== null) ? (
          <View
            style={large ? styles.staffList : styles.chips}
            role="radiogroup"
            aria-label={r.bySpecialist}
          >
            {[
              { id: null, label: r.everyone, description: undefined },
              ...all.staff.map((s) => ({
                id: s.staffId,
                label: staffChip(s, locale),
                description: [
                  s.average == null ? null : ratingLabel(oneDecimal(s.average, locale)),
                  reviewCount(s.count),
                ]
                  .filter(Boolean)
                  .join(', '),
              })),
            ].map((chip) => (
              <ReviewFilter
                key={chip.id ?? 'all'}
                label={chip.label}
                selected={staffId === chip.id}
                description={chip.description}
                onPress={() => selectFilter({ staffId: chip.id })}
              />
            ))}
          </View>
        ) : null}
        {!emptySalon && filters.length > 0 ? (
          <View style={styles.chips} role="radiogroup" aria-label={r.byStars}>
            {[{ rating: null, label: r.allStars }, ...filters].map((chip) => (
              <ReviewFilter
                key={chip.rating ?? 'all'}
                label={chip.label}
                selected={rating === chip.rating}
                description={
                  chip.rating === null
                    ? undefined
                    : `${ratingLabel(String(chip.rating))}, ${reviewCount(stars[chip.rating - 1] ?? 0)}`
                }
                onPress={() => selectFilter({ rating: chip.rating })}
              />
            ))}
          </View>
        ) : null}
        {loading === 'page' ? (
          <View
            accessible
            role="progressbar"
            accessibilityLabel={r.title}
            aria-busy
            style={styles.skeleton}
          >
            <View style={styles.skeletonLine} />
            <View style={[styles.skeletonLine, { width: '65%' }]} />
          </View>
        ) : null}
        {!loading && !failure && items.length === 0 ? (
          <Text role="status" aria-live="polite" style={styles.muted}>
            {r.empty}
          </Text>
        ) : null}
        <ReviewRows
          key={JSON.stringify([staffId, rating])}
          items={items}
          t={t}
          locale={locale}
          api={api}
        />
        <FormFeedback
          failure={failure && { message: errorText(failure.cause, t), retry: failure.retry }}
          retryLabel={t.retry}
        />
        {next && !failure && loading !== 'page' ? (
          <Button
            kind="secondary"
            label={r.more}
            busy={loading === 'more'}
            onPress={() => void load(staffId, rating, next)}
          />
        ) : null}
      </View>
    </Card>
  );
}

const sheet = themedStyles(() => ({
  box: { gap: 8 },
  section: { color: colors.ink, fontSize: 17, fontWeight: '700' },
  summary: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  staffList: { gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    maxWidth: '100%',
    paddingVertical: 6,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  chipText: { maxWidth: '100%', color: colors.ink, fontSize: 14 },
  chipTextOn: { color: colors.onAccent },
  skeleton: { gap: 6, paddingVertical: 8 },
  skeletonLine: { height: 12, borderRadius: 6, backgroundColor: colors.soft },
  row: { paddingVertical: 8, gap: 4 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  stars: { fontSize: 16, color: colors.ink, letterSpacing: 2 },
  text: { fontSize: 15, color: colors.ink },
  muted: { color: colors.muted, fontSize: 13 },
  byline: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  initials: {
    maxWidth: '100%',
    padding: 6,
    borderRadius: 14,
    backgroundColor: colors.soft,
    color: colors.ink,
    fontWeight: '600',
  },
  reply: {
    backgroundColor: colors.soft,
    borderRadius: 8,
    gap: 2,
    paddingLeft: 12,
    paddingVertical: 4,
    borderLeftWidth: 2,
    borderLeftColor: colors.ink,
  },
  replyTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
}));
