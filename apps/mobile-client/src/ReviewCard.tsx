import { memo, useCallback, useEffect, useId, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { ApiError, type ClientApi, type Locale, type VisitReview } from './api';
import { formFailure, isNetworkError, validationField, type FormFailure } from './errors';
import { formatInstant } from './format';
import { FieldGroup, FormFeedback } from './FormFeedback';
import { fill, type Dictionary } from './i18n';
import { reviewFieldError } from './salonReviews';
import { recentReads } from './shop';
import { withNetworkTimeout } from './withNetworkTimeout';
import { Button, colors, FieldInput } from './ui';
import { themedStyles, useTheme } from './theme';

const visitReviews = recentReads<VisitReview>();
const saving = new WeakMap<ClientApi, Map<string, Promise<VisitReview>>>();

function checkedReview(result: VisitReview, previous: VisitReview['review'] = null): VisitReview {
  const review = result?.review;
  // The response permits null, but editing must never erase an existing review.
  if (
    typeof result?.canReview !== 'boolean' ||
    (review === null
      ? previous !== null
      : !review ||
        !Number.isInteger(review.rating) ||
        review.rating < 1 ||
        review.rating > 5 ||
        (review.text !== null && typeof review.text !== 'string') ||
        (review.reply != null && typeof review.reply !== 'string') ||
        (review.private !== undefined && typeof review.private !== 'boolean'))
  ) {
    throw new ApiError(502, 'Invalid visit review response');
  }
  return result;
}

/**
 * Task 165b: "Twoja opinia" in the visit card — after a visit that took place the client gives
 * 1–5 stars to the specialist and a few words, and may change them for 30 days. Nothing is
 * shown when there is nothing to write and nothing written.
 */
export const ReviewCard = memo(function ReviewCard(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  visitId: string;
  staffName: string;
  /** The salon's: the date reads the American way in the USA. */
  timeZone?: string;
  /** Inside the card of the visit, which asks the question itself; the words follow the stars. */
  bare?: boolean;
  onSessionEnded?: () => void;
}) {
  useTheme();
  const { api, t, locale, visitId, bare, onSessionEnded } = props;
  const r = t.review;
  const [state, setState] = useState<VisitReview | null>(null);
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState(0);
  const [text, setText] = useState('');
  const [onlySalon, setOnlySalon] = useState<boolean>();
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<FormFailure | null>(null);
  const [field, setField] = useState<'rating' | 'text'>();
  const ratingErrorId = useId();
  const [loadAttempt, retryLoad] = useState(0);
  const [thanks, setThanks] = useState(false);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    let live = true;
    const pending = saving.get(api)?.get(visitId);
    const read = () =>
      visitReviews.read(api, visitId, async () => {
        const res = checkedReview(await withNetworkTimeout(api.visitReview(visitId)));
        // Published reviews may receive a salon reply before the next visit to this screen.
        if (res.review) visitReviews.clear(api, visitId);
        return res;
      });
    const result = pending
      ? pending.catch((error: unknown) => {
          if (!live) throw error;
          return read();
        })
      : read();
    result
      .then((res) => {
        if (!live) return;
        setState(res);
        setEditing(res.canReview && !res.review);
        setRating(res.review?.rating ?? 0);
        setText(res.review?.text ?? '');
        setOnlySalon(res.review?.private);
      })
      .catch((error: unknown) => {
        if (!live) return;
        if (error instanceof ApiError && error.status === 401) return onSessionEnded?.();
        if (
          isNetworkError(error) ||
          (error instanceof ApiError && (error.status === 429 || error.status >= 500))
        ) {
          const retry = () => {
            setFailure(null);
            retryLoad((attempt) => attempt + 1);
          };
          setFailure({ ...formFailure(error, tRef.current, retry), retry });
        }
      });
    return () => {
      live = false;
    };
  }, [api, visitId, loadAttempt, onSessionEnded]);

  const chooseRating = useCallback((value: number) => {
    setRating(value);
    setFailure(null);
    setField((current) => (current === 'rating' ? undefined : current));
  }, []);

  if (!state) return <FormFeedback failure={failure} retryLabel={t.retry} />;
  if (!state.canReview && !state.review) return null;

  async function send() {
    if (submitting.current) return;
    const invalidField = reviewFieldError(rating, text);
    if (invalidField) return setField(invalidField);
    submitting.current = true;
    setBusy(true);
    setFailure(null);
    setField(undefined);
    // A quick return during a save must wait for the write, even after the read cache expires.
    const writes = saving.get(api) ?? new Map<string, Promise<VisitReview>>();
    saving.set(api, writes);
    visitReviews.clear(api, visitId);
    const write = withNetworkTimeout(api.writeReview(visitId, rating, text.trim(), onlySalon)).then(
      (result) => checkedReview(result, state?.review),
    );
    writes.set(visitId, write);
    try {
      const res = await write;
      setState(res);
      setEditing(false);
      setThanks(true);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && onSessionEnded) return onSessionEnded();
      const invalid = validationField(e, ['rating', 'text']);
      if (invalid) setField(invalid);
      else if (e instanceof ApiError && e.code === 'REVIEW_NOT_POSSIBLE') {
        setFailure({ message: r.notPossible });
      } else {
        const retry = () => void send();
        const error = formFailure(e, tRef.current, retry);
        setFailure(e instanceof ApiError && e.status >= 500 ? { ...error, retry } : error);
      }
    } finally {
      writes.delete(visitId);
      submitting.current = false;
      setBusy(false);
    }
  }

  const until =
    !editing && state.canReview && state.reviewUntil
      ? formatInstant(state.reviewUntil, locale, { day: 'numeric', month: 'long' }, props.timeZone)
      : null;

  return (
    <View style={bare ? styles.bare : styles.box} aria-label={r.title} role="region">
      {bare ? null : (
        <Text role="heading" aria-level={2} style={styles.title}>
          {r.title}
        </Text>
      )}
      {thanks && !editing ? (
        <Text role="status" style={styles.thanks}>
          {r.thanks}
        </Text>
      ) : null}
      {editing ? (
        <>
          {bare ? null : <Text style={styles.ask}>{fill(r.ask, { staff: props.staffName })}</Text>}
          <FieldGroup errorId={ratingErrorId} error={field === 'rating' ? r.badRating : undefined}>
            <RatingPicker
              rating={rating}
              errorId={field === 'rating' ? ratingErrorId : undefined}
              busy={busy}
              r={r}
              chooseRating={chooseRating}
            />
          </FieldGroup>
          {bare && !rating ? null : (
            <>
              <FieldInput
                error={field === 'text' ? r.badText : undefined}
                editable={!busy}
                accessibilityLabel={r.text}
                placeholder={r.text}
                placeholderTextColor={colors.muted}
                value={text}
                onChangeText={(value) => {
                  setText(value);
                  setFailure(null);
                  if (field === 'text') setField(undefined);
                }}
                multiline
                style={styles.input}
              />
              <View role="group" accessibilityLabel={r.shareWho} style={styles.audience}>
                {[false, true].map((privateChoice) => {
                  const selected = privateChoice === Boolean(onlySalon);
                  const label = privateChoice ? r.shareSalon : r.shareAll;
                  return (
                    <Pressable
                      key={label}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      accessibilityState={{ selected, disabled: busy }}
                      aria-pressed={selected}
                      disabled={busy}
                      style={[styles.option, selected && styles.selected]}
                      onPress={() => {
                        setOnlySalon(privateChoice);
                        setFailure(null);
                      }}
                    >
                      <Text style={[styles.text, selected && styles.selectedText]}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {onlySalon ? <Text style={styles.muted}>{r.shareSalonHint}</Text> : null}
              <FormFeedback failure={failure} retryLabel={t.retry} busy={busy} />
              <Button label={r.send} busy={busy} onPress={() => void send()} />
            </>
          )}
        </>
      ) : state.review ? (
        <>
          <Text
            role="img"
            style={styles.given}
            aria-label={fill(r.outOf, { n: String(state.review.rating) })}
          >
            {'★'.repeat(state.review.rating)}
            <Text style={styles.off}>{'☆'.repeat(5 - state.review.rating)}</Text>
          </Text>
          {state.review.text ? <Text style={styles.text}>{state.review.text}</Text> : null}
          {state.review.private ? <Text style={styles.muted}>🔒 {r.privateMark}</Text> : null}
          {state.review.reply ? (
            <View
              style={styles.reply}
              accessible
              accessibilityLabel={`${r.salonReply}: ${state.review.reply}`}
            >
              <Text style={styles.replyTitle}>{r.salonReply}</Text>
              <Text style={styles.text}>{state.review.reply}</Text>
            </View>
          ) : null}
          {state.canReview ? (
            <>
              {until ? (
                <Text style={styles.muted}>{fill(r.changeUntil, { date: until })}</Text>
              ) : null}
              <Button kind="secondary" label={r.change} onPress={() => setEditing(true)} />
            </>
          ) : null}
        </>
      ) : null}
    </View>
  );
});

// Typing a review leaves the rating controls and their current keyboard focus intact.
const RatingPicker = memo(function RatingPicker({
  rating,
  errorId,
  busy,
  r,
  chooseRating,
}: {
  rating: number;
  errorId?: string;
  busy: boolean;
  r: Dictionary['review'];
  chooseRating: (rating: number) => void;
}) {
  useTheme();
  const stars = useRef<(ComponentRef<typeof Pressable> | null)[]>([]);
  useEffect(() => {
    if (errorId && !busy) stars.current[(rating || 1) - 1]?.focus();
  }, [errorId, busy, rating]);
  return (
    <View
      style={styles.stars}
      role="radiogroup"
      aria-label={r.rating}
      aria-invalid={!!errorId}
      aria-describedby={errorId}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable
          key={n}
          role="radio"
          accessibilityState={{ checked: rating === n, disabled: busy }}
          aria-checked={rating === n}
          accessibilityLabel={fill(r.outOf, { n: String(n) })}
          accessibilityHint={errorId ? r.badRating : undefined}
          disabled={busy}
          ref={(node) => {
            stars.current[n - 1] = node;
          }}
          tabIndex={Platform.OS === 'web' ? (!busy && n === (rating || 1) ? 0 : -1) : undefined}
          onKeyDown={(event) => {
            if (busy || Platform.OS !== 'web') return;
            const key = event.nativeEvent.key;
            let next = n;
            if (key === 'ArrowRight' || key === 'ArrowDown') next = n === 5 ? 1 : n + 1;
            else if (key === 'ArrowLeft' || key === 'ArrowUp') next = n === 1 ? 5 : n - 1;
            else if (key !== ' ') return;
            event.preventDefault();
            chooseRating(next);
            stars.current[next - 1]?.focus();
          }}
          onPress={() => chooseRating(n)}
          style={styles.starButton}
        >
          <Text style={[styles.star, n <= rating && styles.starOn]}>{n <= rating ? '★' : '☆'}</Text>
        </Pressable>
      ))}
    </View>
  );
});

const styles = themedStyles(() => ({
  bare: { gap: 10, marginTop: 6 },
  box: {
    gap: 10,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  ask: { fontSize: 15, color: colors.ink },
  thanks: { color: colors.success, fontSize: 15, fontWeight: '600' },
  audience: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: {
    maxWidth: '100%',
    minWidth: 44,
    minHeight: 44,
    padding: 10,
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
  },
  selected: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  selectedText: { color: colors.onAccent },
  stars: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  starButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  star: { fontSize: 32, color: colors.muted },
  starOn: { color: colors.ink },
  given: { fontSize: 22, color: colors.ink, letterSpacing: 2 },
  off: { color: colors.muted },
  text: { fontSize: 15, color: colors.ink, lineHeight: 21 },
  muted: { color: colors.muted, fontSize: 13 },
  // Task 211: the salon's public answer under the client's review.
  reply: {
    gap: 2,
    paddingLeft: 12,
    paddingVertical: 4,
    borderLeftWidth: 2,
    borderLeftColor: colors.ink,
  },
  replyTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
  input: {
    minHeight: 80,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 10,
    padding: 10,
    fontSize: 15,
    color: colors.ink,
    textAlignVertical: 'top',
  },
}));
