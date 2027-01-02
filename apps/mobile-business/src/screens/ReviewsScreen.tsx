import { FormView, FormButton, FormGroup, renderFormScroll } from '../FormScrollView';
import { onReadRetry } from '../network';
import {
  type ComponentRef,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type ReviewSettings,
  type SalonReviews,
} from '../api';
import { unconfirmedWrite, writeErrorText } from '../guard';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { shareCsv } from '../share';
import { csvTools } from './csvTools';
import { fill, type Dictionary } from '../i18n';
import {
  appendReviews,
  confirmedReply,
  readReview,
  REPLY_LIMIT,
  replyProblem,
  reviewHoursChoices,
  reviewLine,
  reviewSettingsChanged,
  reviewSummary,
  serviceReviewChip,
  staffReviewChip,
  starChips,
  stars,
  withReviewReply,
  type Review,
} from '../reviews';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { reportWords, type ReportReason } from './reportWords';
import type { SalonChoice } from './SalonsScreen';
import { SalonReadCache, useScreenLifetime, withNetworkTimeout } from './HistoryScreen';
import { themedStyles } from '../theme';

// Store completed pages for each filter only for the current salon session.
const reviewsCache = new WeakMap<
  SalonChoice,
  Map<string, { value: SalonReviews; unansweredOnly: boolean; expires: number }>
>();
/** A review alert can arrive before the previous list expires. Keep unsent replies. */
export function invalidateReviewPages(salon: SalonChoice) {
  reviewsCache.delete(salon);
}
// Drafts survive leaving the screen. Keep their retry checks for the same salon session.
const uncertainReplies = new WeakMap<SalonChoice, Set<string>>();
const pendingReplies = new WeakMap<SalonChoice, Map<string, Promise<Review | undefined>>>();
function recentPages(salon: SalonChoice) {
  let pages = reviewsCache.get(salon);
  if (!pages) {
    pages = new Map();
    reviewsCache.set(salon, pages);
  }
  const now = Date.now();
  for (const [key, entry] of pages) if (entry.expires <= now) pages.delete(key);
  return pages;
}
function cacheReply(salon: SalonChoice, saved: Review) {
  const pages = new Map(recentPages(salon));
  for (const [key, entry] of pages) {
    const value = withReviewReply(entry.value, saved, entry.unansweredOnly);
    if (value) pages.set(key, { ...entry, value });
    else pages.delete(key); // The filtered count or an unloaded page may have changed.
  }
  reviewsCache.set(salon, pages);
}
const settingsCache = new SalonReadCache<ReviewSettings>();
type ReplyDraft = Pick<Review, 'updatedAt' | 'repliedAt'> & { text: string };
type ReplyEditor = {
  editing: boolean;
  busy?: boolean;
  validateText?: boolean;
  conflict?: boolean;
  error?: string;
};

function focusResult(target: ComponentRef<typeof View> | null) {
  if (!target) return;
  if (Platform.OS === 'web') target.focus();
  else AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
}

/**
 * Task 201: "Opinie" in the business app — the average, then each review: stars, the client's
 * words, who, what, with whom and when. Newest first, 20 at a time. Task 211: the owner and
 * managers answer a review publicly, change or remove the answer. Task 341: they also switch
 * collecting reviews on or off and choose when the client is asked, as in the cabinet.
 * Task 381: "★ 1 (2)" chips — only the reviews with that many stars. Task 382: "Bez odpowiedzi
 * (n)" for the owner and managers — only the reviews they have not answered yet. Task 383:
 * "Kasia ★ 4,8 (12)" chips — only the reviews of one specialist. Task 420: "Broda ★ 4,5 (6)"
 * chips — only the reviews of visits for one service. Task 385: "Pobierz CSV opinii"
 * for the owner and managers — the reviews shown, as a file.
 */
export function ReviewsScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  onBack: () => void;
}) {
  const { api, t, salon, onBack } = props;
  const manager = salon.role !== 'staff';
  const r = t.reviews;
  const [page, setPage] = useState<SalonReviews | null>(null);
  const displayed = useRef<SalonReviews | null>(null);
  const show = useCallback((value: SalonReviews | null) => {
    displayed.current = value;
    setPage(value);
  }, []);
  const [rating, setRating] = useState<number | null>(null);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [unanswered, setUnanswered] = useState(false);
  const key = JSON.stringify([staffId, serviceId, rating, unanswered]);
  const lifetime = useScreenLifetime(salon, key);
  const request = useRef<AbortSignal | null>(null);
  const [editors, setEditors] = useState<Record<string, ReplyEditor | undefined>>({});
  const [infoOpen, setInfoOpen] = useState(false);
  // Mount options on first use and keep unsaved settings when collapsed.
  const [menuOpen, setMenuOpen] = useState<boolean | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvInfo, setCsvInfo] = useState('');

  const downloadCsv = async () => {
    if (csvBusy) return;
    const signal = lifetime.current!.signal;
    setCsvBusy(true);
    setCsvInfo('');
    try {
      const file = await withNetworkTimeout(
        api.reviewsCsv(salon.orgId, salon.locationId, props.locale, {
          staffId: staffId ?? undefined,
          serviceId: serviceId ?? undefined,
          rating: rating ?? undefined,
          unanswered,
        }),
      );
      if (signal.aborted) return;
      const result = await shareCsv(file, csvTools());
      if (!signal.aborted) setCsvInfo(result === 'failed' ? r.csvFailed : '');
    } catch (e) {
      if (!signal.aborted) setCsvInfo(errorText(e, t));
    } finally {
      if (!signal.aborted) setCsvBusy(false);
    }
  };
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; older: boolean } | null>(null);
  const summaryTarget = useRef<ComponentRef<typeof View>>(null);
  const focusSummary = useRef(false);
  useLayoutEffect(() => {
    if (focusSummary.current) {
      focusSummary.current = false;
      focusResult(summaryTarget.current);
    }
  }, [page]);
  const displayedFilter = useRef({ key, unanswered });
  const load = useCallback(
    async (previous?: SalonReviews) => {
      const signal = lifetime.current!.signal;
      if (request.current === signal || (previous && !previous.nextBefore)) return;
      onReadRetry(signal, () => void load(previous));
      request.current = signal;
      setBusy(true);
      setFailure(null);
      try {
        // On return, an earlier editor may still be publishing. Read the
        // updated list and draft together before mounting any reply editors.
        const pending = pendingReplies.get(salon);
        if (!displayed.current && pending?.size) {
          await Promise.allSettled(pending.values());
          if (signal.aborted || request.current !== signal) return;
        }
        let pages = recentPages(salon);
        let cached = previous ? undefined : pages.get(key);
        let result: SalonReviews;
        // A write can finish while an older GET is in flight. Read from the new
        // cache generation (or retry the affected page) before displaying it.
        for (;;) {
          result =
            cached?.value ??
            (await withNetworkTimeout(
              api.reviews(
                salon.orgId,
                salon.locationId,
                {
                  before: previous?.nextBefore ?? undefined,
                  staffId: staffId ?? undefined,
                  serviceId: serviceId ?? undefined,
                  rating: rating ?? undefined,
                  unanswered,
                },
                signal,
              ),
              signal,
            ));
          if (signal.aborted || request.current !== signal) return;
          const latest = recentPages(salon);
          if (pages === latest) break;
          pages = latest;
          cached = previous ? undefined : pages.get(key);
        }
        const current = displayed.current;
        const merged =
          previous && current
            ? {
                ...result,
                ...(previous === current
                  ? {}
                  : { enabled: current.enabled, unanswered: current.unanswered }),
                items: appendReviews(current.items, result.items),
              }
            : cached
              ? result
              : { ...result, items: appendReviews([], result.items) };
        if (!cached)
          pages.set(key, {
            value: merged,
            unansweredOnly: unanswered,
            expires: Date.now() + 60_000,
          });
        displayedFilter.current = { key, unanswered };
        show(merged);
      } catch (e) {
        if (!signal.aborted && request.current === signal) {
          setFailure({
            message: previous ? writeErrorText(e, t) : errorText(e, t),
            older: Boolean(previous),
          });
        }
      } finally {
        if (!signal.aborted && request.current === signal) {
          request.current = null;
          setBusy(false);
        }
      }
    },
    [api, salon, t, rating, unanswered, staffId, serviceId, key, lifetime, show],
  );

  useEffect(() => {
    setCsvInfo('');
    setCsvBusy(false);
    void load();
  }, [load]);

  const edit = useCallback((id: string, editor?: ReplyEditor) => {
    setEditors((current) => ({ ...current, [id]: editor }));
  }, []);
  const cancel = useCallback(
    (review: Review) => {
      edit(review.id);
      const current = displayed.current;
      if (current && displayedFilter.current.unanswered && review.reply) {
        show({ ...current, items: current.items.filter((item) => item.id !== review.id) });
      }
    },
    [edit, show],
  );
  const screen = useScreenLifetime(salon);
  const reply = useCallback(
    async (review: Review, value: string | null, editor: ReplyEditor, onSaved: () => void) => {
      let pending = pendingReplies.get(salon);
      if (review.private || pending?.has(review.id)) return;
      if (!pending) {
        pending = new Map();
        pendingReplies.set(salon, pending);
      }
      let uncertain = uncertainReplies.get(salon);
      if (!uncertain) {
        uncertain = new Set();
        uncertainReplies.set(salon, uncertain);
      }
      const signal = screen.current!.signal;
      edit(review.id, { ...editor, busy: true, error: undefined });
      try {
        const read = (before?: string) =>
          withNetworkTimeout(
            api.reviews(salon.orgId, salon.locationId, { before }, signal),
            signal,
          );
        // Only a confirmed reply can replace the row and clear its draft.
        const confirmed = (saved: Review) => {
          if (
            saved?.id !== review.id ||
            saved.reply !== value ||
            !saved.updatedAt ||
            (value === null ? saved.repliedAt !== null : !saved.repliedAt)
          )
            throw new Error('Incomplete review reply confirmation');
          return saved;
        };
        const publish = async () => {
          if (uncertain.has(review.id)) {
            const found = await confirmedReply(read, review.id, value);
            if (found) return confirmed(found);
          }
          const expectedUpdatedAt = review.updatedAt;
          try {
            const saved = await withNetworkTimeout(
              value === null
                ? api.removeReviewReply(salon.orgId, salon.locationId, review.id, {
                    expectedRepliedAt: review.repliedAt ?? undefined,
                    expectedUpdatedAt,
                  })
                : api.replyToReview(salon.orgId, salon.locationId, review.id, value, {
                    expectedRepliedAt: review.repliedAt,
                    expectedUpdatedAt,
                  }),
            );
            return confirmed(saved);
          } catch (e) {
            if (!(e instanceof ApiError && e.code === 'VERSION_CONFLICT')) throw e;
            reviewsCache.delete(salon);
            if (signal.aborted) throw e;
            const latest = await readReview(read, review.id);
            if (!latest || signal.aborted) throw e;
            uncertain.delete(review.id);
            cacheReply(salon, latest);
            // Keep the editor visible even under "unanswered" until the manager chooses.
            const current = displayed.current;
            const updated = current && withReviewReply(current, latest, false);
            if (updated) show(updated);
            edit(review.id, { ...editor, busy: false, conflict: true, error: undefined });
            return;
          }
        };
        const write = publish().then((saved) => {
          if (!saved) return;
          uncertain.delete(review.id);
          cacheReply(salon, saved);
          onSaved();
          return saved;
        });
        pending.set(review.id, write);
        const saved = await write;
        if (!saved || signal.aborted) return;
        edit(review.id);
        const current = displayed.current;
        const filter = displayedFilter.current;
        if (current) {
          const updated =
            recentPages(salon).get(filter.key)?.value ??
            withReviewReply(current, saved, filter.unanswered);
          if (updated) {
            focusSummary.current =
              !!saved.reply &&
              filter.unanswered &&
              current.items.some((item) => item.id === saved.id);
            show(updated);
          }
        }
      } catch (e) {
        if (unconfirmedWrite(e)) uncertain.add(review.id);
        if (!signal.aborted)
          edit(review.id, { ...editor, busy: false, error: writeErrorText(e, t) });
      } finally {
        pending.delete(review.id);
      }
    },
    [api, salon, screen, edit, show, t],
  );
  const settingsSaved = useCallback(
    (enabled: boolean) => {
      // Saving collection settings invalidates the list, including a previously empty page.
      if (displayed.current) show({ ...displayed.current, enabled });
    },
    [show],
  );

  const report = useCallback(
    (reviewId: string, why: { reason: ReportReason; text?: string }) =>
      api.reportReview(salon.orgId, salon.locationId, { reviewId, ...why }),
    [api, salon],
  );

  const { locale, timeZone } = props;
  const renderItem = useCallback(
    ({ item }: { item: Review }) => (
      <ReviewRow
        review={item}
        manager={manager && !item.private}
        t={t}
        locale={locale}
        timeZone={timeZone}
        editor={editors[item.id]}
        cancel={cancel}
        edit={edit}
        reply={reply}
        report={report}
      />
    ),
    [manager, t, locale, timeZone, editors, edit, cancel, reply, report],
  );
  const summary = page;
  const count = page?.count ?? 0;
  const average = page?.average ?? null;
  const summaryText = useMemo(
    () => reviewSummary({ count, average }, t, locale),
    [count, average, t, locale],
  );
  const team = page?.staff ?? [];
  const services = page?.services ?? [];
  const unansweredCount = page?.unanswered ?? 0;
  const chips = starChips(page?.stars ?? [], rating);

  // Android's back button closes the screen instead of the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack]);

  const retry = failure?.message ? (
    <>
      <ErrorText>{failure.message}</ErrorText>
      <Button
        kind="secondary"
        label={t.day.refresh}
        onPress={() => void load(failure.older && page ? page : undefined)}
      />
    </>
  ) : undefined;
  return (
    <FlatList
      renderScrollComponent={renderFormScroll}
      data={page?.items ?? []}
      renderItem={renderItem}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={styles.header}>
          <Button kind="link" label={r.back} onPress={onBack} />
          <View style={styles.actions}>
            <Heading>{r.title}</Heading>
            <Button
              kind="link"
              label="i"
              a11yLabel={r.info}
              expanded={infoOpen}
              onPress={() => setInfoOpen(!infoOpen)}
            />
            {manager ||
            chips.length > 0 ||
            team.length > 1 ||
            staffId !== null ||
            services.length > 1 ||
            serviceId !== null ? (
              <Button
                kind="secondary"
                label="⋯"
                a11yLabel={r.options}
                expanded={!!menuOpen}
                onPress={() => setMenuOpen(!menuOpen)}
              />
            ) : null}
          </View>
          {infoOpen ? (
            <View style={styles.gap}>
              <Text style={styles.muted}>{r.hint}</Text>
              <Text style={styles.muted}>{r.settingsHint}</Text>
              {!manager && summary && !summary.enabled ? (
                <Text style={styles.note}>{r.off}</Text>
              ) : null}
            </View>
          ) : null}
          {!failure?.older && retry}
          {summary && summary.count > 0 ? (
            <View
              ref={summaryTarget}
              tabIndex={-1}
              accessible
              accessibilityRole="header"
              accessibilityLabel={summaryText}
            >
              <Text style={styles.summary}>{summaryText}</Text>
            </View>
          ) : null}
          {menuOpen !== null && (
            <View style={menuOpen ? styles.header : styles.hidden}>
              {manager ? (
                <ReviewSettingsCard api={api} t={t} salon={salon} onSaved={settingsSaved} />
              ) : null}
              {manager && summary && summary.count > 0 ? (
                <Button
                  kind="secondary"
                  label={r.csv}
                  busy={csvBusy}
                  onPress={() => void downloadCsv()}
                />
              ) : null}
              {csvInfo ? <ErrorText>{csvInfo}</ErrorText> : null}
              {team.length > 1 || staffId !== null ? (
                <View style={styles.actions} role="group" aria-label={r.bySpecialist}>
                  {[
                    { staffId: null, label: r.everyone },
                    ...team.map((s) => ({
                      staffId: s.staffId,
                      label: staffReviewChip(s, props.locale),
                    })),
                  ].map((chip) => (
                    <Pressable
                      accessibilityLabel={chip.label}
                      key={chip.staffId ?? 'all'}
                      accessibilityRole="button"
                      aria-pressed={staffId === chip.staffId}
                      accessibilityState={{ selected: staffId === chip.staffId }}
                      onPress={() => {
                        if (staffId === chip.staffId) return;
                        setStaffId(chip.staffId);
                        setRating(null);
                      }}
                      style={[styles.chip, staffId === chip.staffId && styles.chipOn]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          staffId === chip.staffId && { color: colors.onAccent },
                        ]}
                      >
                        {chip.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {services.length > 1 || serviceId !== null ? (
                <View style={styles.actions} role="group" aria-label={r.byService}>
                  {[
                    { serviceId: null, label: r.allServices },
                    ...services.map((s) => ({
                      serviceId: s.serviceId,
                      label: serviceReviewChip(s, props.locale),
                    })),
                  ].map((chip) => (
                    <Pressable
                      accessibilityLabel={chip.label}
                      key={chip.serviceId ?? 'all'}
                      accessibilityRole="button"
                      aria-pressed={serviceId === chip.serviceId}
                      accessibilityState={{ selected: serviceId === chip.serviceId }}
                      onPress={() => {
                        if (serviceId === chip.serviceId) return;
                        setServiceId(chip.serviceId);
                        setRating(null);
                      }}
                      style={[styles.chip, serviceId === chip.serviceId && styles.chipOn]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          serviceId === chip.serviceId && { color: colors.onAccent },
                        ]}
                      >
                        {chip.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {chips.length > 0 ? (
                <View style={styles.actions} role="group" aria-label={r.byStars}>
                  {[{ rating: null, label: r.allStars }, ...chips].map((chip) => (
                    <Pressable
                      accessibilityLabel={chip.label}
                      key={chip.rating ?? 'all'}
                      accessibilityRole="button"
                      aria-pressed={rating === chip.rating}
                      accessibilityState={{ selected: rating === chip.rating }}
                      onPress={() => setRating(chip.rating)}
                      style={[styles.chip, rating === chip.rating && styles.chipOn]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          rating === chip.rating && { color: colors.onAccent },
                        ]}
                      >
                        {chip.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {manager && (unansweredCount > 0 || unanswered) ? (
                <View style={styles.actions}>
                  <Pressable
                    accessibilityLabel={fill(r.unanswered, { n: String(unansweredCount) })}
                    accessibilityRole="button"
                    aria-pressed={unanswered}
                    accessibilityState={{ selected: unanswered }}
                    onPress={() => setUnanswered(!unanswered)}
                    style={[styles.chip, unanswered && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, unanswered && { color: colors.onAccent }]}>
                      {fill(r.unanswered, { n: String(unansweredCount) })}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          )}
        </View>
      }
      ListEmptyComponent={
        failure ? undefined : !page || busy ? (
          <View
            style={styles.row}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={t.loading}
            accessibilityState={{ busy: true }}
          >
            <Text style={styles.muted}>{t.loading}</Text>
            <View aria-hidden style={[styles.skeletonLine, { width: '40%' }]} />
            <View aria-hidden style={styles.skeletonLine} />
          </View>
        ) : page.nextBefore ? undefined : (
          <Text role="status" style={styles.muted}>
            {r.none}
          </Text>
        )
      }
      ListFooterComponent={
        failure?.older ? (
          retry
        ) : displayedFilter.current.key === key && page?.nextBefore && !failure ? (
          <Button kind="secondary" label={r.more} busy={busy} onPress={() => void load(page)} />
        ) : undefined
      }
    />
  );
}

const ReviewRow = memo(function ReviewRow(props: {
  review: Review;
  manager: boolean;
  t: Dictionary;
  locale: Locale;
  timeZone: string;
  editor?: ReplyEditor;
  cancel: (review: Review) => void;
  report: (id: string, why: { reason: ReportReason; text?: string }) => Promise<void>;
  edit: (id: string, editor?: ReplyEditor) => void;
  reply: (
    review: Review,
    value: string | null,
    editor: ReplyEditor,
    onSaved: () => void,
  ) => Promise<void>;
}) {
  const { review, t } = props;
  const [draft, setDraft, resetDraft] = useFormDraft<ReplyDraft | string | null>(
    `reviews.${review.id}.reply`,
    null,
  );
  const editor = props.editor ?? { editing: props.manager && draft !== null };
  const { busy, error } = editor;
  const editing = props.manager && editor.editing;
  // Older app versions stored only the text. Show the current answer alongside such drafts.
  const text = typeof draft === 'string' ? draft : (draft?.text ?? review.reply ?? '');
  const conflict =
    editor.conflict ||
    (editing &&
      draft !== null &&
      (typeof draft === 'string' ||
        draft.updatedAt !== review.updatedAt ||
        draft.repliedAt !== review.repliedAt));
  const r = t.reviews;
  const line = useMemo(
    () => reviewLine(review, t, props.locale, props.timeZone),
    [review, t, props.locale, props.timeZone],
  );
  const problem = editor.validateText ? replyProblem(text) : null;
  const fieldError =
    problem === 'empty'
      ? r.replyRequired
      : problem === 'tooLong'
        ? `${text.trim().length} / ${REPLY_LIMIT}`
        : error;
  const result = useRef<ComponentRef<typeof View>>(null);
  const focusSavedReply = useRef(false);
  useLayoutEffect(() => {
    if (focusSavedReply.current && !editing) {
      focusSavedReply.current = false;
      focusResult(result.current);
    }
  }, [editing, review]);
  const errorId = `reply-error-${review.id}`;
  function submit(value: string | null) {
    return props.reply(review, value, editor, () => {
      focusSavedReply.current = value !== null;
      resetDraft();
    });
  }
  function publish() {
    if (replyProblem(text)) {
      props.edit(review.id, { ...editor, validateText: true, error: undefined });
      return;
    }
    return submit(text.trim());
  }
  return (
    <View role="group" accessibilityLabel={line} style={styles.row}>
      <View style={styles.gap}>
        <Text
          accessible
          accessibilityRole="image"
          accessibilityLabel={fill(t.reports.ratings, { stars: `${review.rating}/5` })}
          style={styles.stars}
        >
          {stars(review.rating)}
        </Text>
        {review.private ? <Text style={styles.replyTitle}>{r.privateMessage}</Text> : null}
        {review.hidden ? (
          <Text style={styles.replyTitle}>{reportWords[props.locale].hiddenTag}</Text>
        ) : null}
        {review.text ? <Text style={styles.text}>{review.text}</Text> : null}
        <Text style={styles.muted}>{line}</Text>
      </View>
      {conflict ? <ErrorText>{r.replyConflict}</ErrorText> : null}
      {review.reply && (!editing || conflict) ? (
        <View
          ref={result}
          tabIndex={-1}
          style={styles.reply}
          accessible
          accessibilityLabel={`${r.replyLabel}: ${review.reply}`}
        >
          <Text style={styles.replyTitle}>{r.replyLabel}</Text>
          <Text style={styles.text}>{review.reply}</Text>
        </View>
      ) : null}
      {editing ? (
        <FormView style={styles.gap}>
          <FormGroup>
            <TextInput
              accessibilityLabel={r.replyLabel}
              aria-required
              aria-invalid={Boolean(fieldError)}
              aria-describedby={fieldError ? errorId : undefined}
              accessibilityHint={fieldError}
              placeholder={r.replyLabel}
              placeholderTextColor={colors.placeholder}
              editable={!busy}
              value={text}
              onChangeText={(text) => {
                setDraft((previous) => ({
                  text,
                  ...(previous && typeof previous !== 'string'
                    ? { updatedAt: previous.updatedAt, repliedAt: previous.repliedAt }
                    : { updatedAt: review.updatedAt, repliedAt: review.repliedAt }),
                }));
                if (error) props.edit(review.id, { ...editor, error: undefined });
              }}
              multiline
              scrollEnabled
              style={[styles.input, styles.multiline, fieldError && { borderColor: colors.danger }]}
            />
            {fieldError ? (
              <View nativeID={errorId}>
                <ErrorText>! {fieldError}</ErrorText>
              </View>
            ) : null}
          </FormGroup>
          <Text style={styles.muted}>{r.replyHint}</Text>
          <FormButton label={r.replySave} busy={busy} onPress={publish} />
          <Button
            kind="link"
            disabled={busy}
            label={r.replyCancel}
            onPress={() => {
              setDraft(null);
              props.cancel(review);
            }}
          />
        </FormView>
      ) : props.manager ? (
        <View style={styles.actions}>
          <Button
            kind="secondary"
            disabled={busy}
            label={review.reply ? r.replyChange : r.reply}
            onPress={() => props.edit(review.id, { ...editor, editing: true, error: undefined })}
          />
          {review.reply ? (
            <Button kind="link" label={r.replyRemove} busy={busy} onPress={() => submit(null)} />
          ) : null}
        </View>
      ) : null}
      {!editing && error ? <ErrorText>{error}</ErrorText> : null}
      {props.manager && !editing && !review.private && !review.hidden ? (
        <ReportReview
          words={reportWords[props.locale]}
          t={t}
          send={(why) => props.report(review.id, why)}
        />
      ) : null}
    </View>
  );
});

/** N97: the owner or a manager asks VIBNI to look at a review. */
function ReportReview(props: {
  words: (typeof reportWords)[Locale];
  t: Dictionary;
  send: (why: { reason: ReportReason; text?: string }) => Promise<void>;
}) {
  const { words, t } = props;
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [text, setText] = useState('');
  const [state, setState] = useState<'closed' | 'form' | 'sending' | 'sent'>('closed');
  const [error, setError] = useState('');
  if (state === 'sent')
    return (
      <Text role="status" style={styles.info}>
        {words.sent}
      </Text>
    );

  async function send() {
    if (!reason) return;
    setState('sending');
    setError('');
    try {
      await withNetworkTimeout(props.send({ reason, text: text.trim() || undefined }));
      setState('sent');
    } catch (e) {
      setState('form');
      setError(errorText(e, t));
    }
  }

  return (
    <>
      <Button
        kind="link"
        label={words.report}
        expanded={state !== 'closed'}
        disabled={state === 'sending'}
        onPress={() => setState(state === 'closed' ? 'form' : 'closed')}
      />
      {state !== 'closed' ? (
        <FormView style={styles.gap}>
          <View role="group" accessibilityLabel={words.report} style={styles.actions}>
            {(Object.keys(words.reasons) as ReportReason[]).map((key) => (
              <Chip
                key={key}
                label={words.reasons[key]}
                on={reason === key}
                disabled={state === 'sending'}
                onPress={() => setReason(key)}
              />
            ))}
          </View>
          <TextInput
            accessibilityLabel={words.details}
            placeholder={words.details}
            placeholderTextColor={colors.placeholder}
            value={text}
            onChangeText={setText}
            maxLength={500}
            multiline
            editable={state !== 'sending'}
            style={[styles.input, styles.multiline]}
          />
          {error ? <ErrorText>{error}</ErrorText> : null}
          <Button
            label={words.send}
            disabled={!reason}
            busy={state === 'sending'}
            onPress={() => void send()}
          />
        </FormView>
      ) : null}
    </>
  );
}

/** Task 341: "Ustawienia opinii" (owners and managers; the server checks the role too). */
const ReviewSettingsCard = memo(function ReviewSettingsCard(props: {
  api: BusinessApi;
  t: Dictionary;
  salon: SalonChoice;
  onSaved: (enabled: boolean) => void;
}) {
  const { api, t, salon } = props;
  const r = t.reviews;
  const [saved, setSaved] = useState<ReviewSettings | null>(null);
  const [form, setForm] = useState<ReviewSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const verify = useRef(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  const lifetime = useScreenLifetime(salon);
  const load = useCallback(async () => {
    const signal = lifetime.current!.signal;
    if (signal.aborted) return;
    const current = await settingsCache.read(
      salon,
      () => api.reviewSettings(salon.orgId, salon.locationId, signal),
      '',
      signal,
    );
    if (signal.aborted) return;
    setSaved(current);
    setForm(current);
  }, [api, salon, lifetime]);

  const loadSettings = useCallback(() => {
    const signal = lifetime.current!.signal;
    setNote(null);
    load().catch((e) => {
      if (!signal.aborted) setNote({ text: errorText(e, t), bad: true });
    });
  }, [load, t, lifetime]);

  useEffect(loadSettings, [loadSettings]);

  if (!saved || !form) {
    return note ? (
      <Card>
        <Text style={styles.replyTitle}>{r.settings}</Text>
        <ErrorText>{note.text}</ErrorText>
        <Button kind="secondary" label={t.day.refresh} onPress={loadSettings} />
      </Card>
    ) : null;
  }

  async function save() {
    if (!form || saving.current) return;
    saving.current = true;
    const signal = lifetime.current!.signal;
    setBusy(true);
    setNote(null);
    try {
      const reconcile = async () => {
        settingsCache.clear(salon);
        const current = await withNetworkTimeout(
          api.reviewSettings(salon.orgId, salon.locationId, signal),
          signal,
        );
        if (signal.aborted) return;
        verify.current = false;
        settingsCache.set(salon, current);
        if (!reviewSettingsChanged(current, form)) return current;
        if (current.version === form.version) return null;
        setSaved(current);
        setForm({ ...form, version: current.version });
        setNote({ text: r.conflict, bad: true });
      };
      let done = verify.current ? await reconcile() : null;
      if (done === undefined) return;
      if (done === null) {
        try {
          done = await withNetworkTimeout(
            api.saveReviewSettings(salon.orgId, salon.locationId, form),
          );
        } catch (e) {
          verify.current =
            unconfirmedWrite(e) || (e instanceof ApiError && e.code === 'VERSION_CONFLICT');
          if (!(e instanceof ApiError && e.code === 'VERSION_CONFLICT')) throw e;
          done = await reconcile();
          if (!done) return;
        }
      }
      settingsCache.set(salon, done);
      reviewsCache.delete(salon);
      if (signal.aborted) return;
      setSaved(done);
      setForm(done);
      props.onSaved(done.enabled);
      setNote({ text: r.saved, bad: false });
    } catch (e) {
      if (signal.aborted) return;
      setNote({ text: writeErrorText(e, t), bad: true });
    } finally {
      saving.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <Card>
      <Text style={styles.replyTitle} role="heading">
        {r.settings}
      </Text>
      <View role="group" accessibilityLabel={r.settings} style={styles.actions}>
        <Chip
          disabled={busy}
          label={r.collect}
          on={form.enabled}
          onPress={() => setForm({ ...form, enabled: true })}
        />
        <Chip
          disabled={busy}
          label={r.dontCollect}
          on={!form.enabled}
          onPress={() => setForm({ ...form, enabled: false })}
        />
      </View>
      {form.enabled ? (
        <>
          <Text style={styles.muted}>{r.askAfter}</Text>
          <View role="group" accessibilityLabel={r.askAfter} style={styles.actions}>
            {reviewHoursChoices(form.requestHours).map((n) => (
              <Chip
                disabled={busy}
                key={n}
                label={fill(r.hours, { n: String(n) })}
                a11yLabel={fill(r.hoursLabel, { n: String(n) })}
                on={form.requestHours === n}
                onPress={() => setForm({ ...form, requestHours: n })}
              />
            ))}
          </View>
        </>
      ) : null}
      {note ? (
        note.bad ? (
          <ErrorText>{note.text}</ErrorText>
        ) : (
          <Text role="status" style={styles.info}>
            {note.text}
          </Text>
        )
      ) : null}
      <Button
        label={r.save}
        busy={busy}
        disabled={!reviewSettingsChanged(saved, form) && saved.version > 0}
        onPress={() => void save()}
      />
    </Card>
  );
});

function Chip(props: {
  label: string;
  a11yLabel?: string;
  on: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.a11yLabel ?? props.label}
      aria-pressed={props.on}
      disabled={props.disabled}
      accessibilityState={{ selected: props.on, disabled: props.disabled }}
      onPress={props.onPress}
      style={[styles.chip, props.on && styles.chipOn]}
    >
      <Text style={[styles.chipText, props.on && { color: colors.onAccent }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  hidden: { display: 'none' },
  gap: { gap: 4, minWidth: 0 },
  skeletonLine: { height: 12, borderRadius: 6, backgroundColor: colors.soft },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  reply: {
    marginTop: 4,
    paddingLeft: 12,
    paddingVertical: 4,
    borderLeftWidth: 2,
    borderLeftColor: colors.ink,
    gap: 2,
  },
  replyTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  },
  multiline: {
    minHeight: 80,
    maxHeight: 144,
    textAlignVertical: 'top',
    ...Platform.select({ web: { fieldSizing: 'content' } }),
  },
  screen: { padding: 20 },
  header: { gap: 12, marginBottom: 12 },
  row: {
    backgroundColor: colors.card,
    padding: 12,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  stars: { fontSize: 18, color: colors.ink, letterSpacing: 2 },
  summary: { fontSize: 20, fontWeight: '700', color: colors.ink },
  text: { fontSize: 16, color: colors.ink },
  note: { fontSize: 14, color: colors.ink },
  muted: { color: colors.muted, fontSize: 14 },
  info: { color: colors.success, fontSize: 15 },
  chip: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    maxWidth: '100%',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 22, // Keep the 44-point pill ends even when the label wraps.
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { maxWidth: '100%', fontSize: 15, color: colors.ink },
}));
