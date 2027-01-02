import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';
import { BackHandler, Platform, ScrollView, Text, type TextInputProps, View } from 'react-native';
import {
  ApiError,
  type ClientApi,
  type ClientPerson,
  type ClientVoucherOrder,
  type Locale,
  newRequestKey,
} from '../../api';
import { errorText, isNetworkError } from '../../errors';
import { FormFeedback } from '../../FormFeedback';
import { formatPrice, LOCALE_TAGS, parseInstant } from '../../format';
import { fill, type Dictionary } from '../../i18n';
import {
  Button,
  Card,
  colors,
  ErrorText,
  FieldInput,
  Heading,
  LoadingCards,
  Pressable,
} from '../../ui';
import { typedAmount, type VoucherSalon } from '../../voucherBuy';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { wrapText } from '../profile/text';
import { SignInForm } from '../SignInScreen';
import { useLargeText } from '../useLargeText';
import { waysToPay, buyWords } from './buyWords';
import { usCardWords } from './usCardWords';
import { GiftCard } from './GiftCard';
import { themedStyles } from '../../theme';

type Step = 'salon' | 'amount' | 'card' | 'pay';
type SalonRow = Awaited<ReturnType<ClientApi['voucherSalons']>>['items'][number];

/**
 * Buying a gift voucher in short steps: (salon) → amount and for whom → card, for a gift only →
 * order. It is paid for at the salon.
 */
export function BuyVoucher(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  /** From a salon's page; without it the client picks a salon they know first. */
  salon?: VoucherSalon;
  signedIn: boolean;
  onSignedIn: (person: ClientPerson) => void;
  onSessionEnded: () => void;
  onBack: () => void;
  onOrdered: (order: ClientVoucherOrder) => void;
}) {
  const { api, t, locale, signedIn } = props;
  const words = buyWords[locale];
  const [salon, setSalon] = useState(props.salon);
  const [step, setStep] = useState<Step>(props.salon ? 'amount' : 'salon');
  const [preset, setPreset] = useState<number | null>(() =>
    props.salon ? firstChoice(props.salon) : null,
  );
  const [own, setOwn] = useState('');
  const [amountError, setAmountError] = useState(false);
  const [isGift, setIsGift] = useState(false);
  const [to, setTo] = useState('');
  const [wish, setWish] = useState('');
  const [from, setFrom] = useState<string | null>(null);
  const [toError, setToError] = useState(false);
  const [known, setKnown] = useState<{ name: string | null } | null>(null);
  const [buyer, setBuyer] = useState('');
  const [buyerError, setBuyerError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const ordering = useRef(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // Whether any salon knows the client by name: only then the name is not asked for.
  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    void api
      .clientContact(controller.signal)
      .then(({ name }) => {
        if (!controller.signal.aborted) setKnown({ name });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, signedIn]);

  function go(next: Step) {
    setFailure(null);
    setStep(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function back() {
    if (busy) return;
    if (step === 'pay') go(isGift ? 'card' : 'amount');
    else if (step === 'card') go('amount');
    else if (step === 'amount' && !props.salon) go('salon');
    else props.onBack();
  }
  const pressedBack = useEffectEvent(back);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      pressedBack();
      return true;
    });
    return () => sub.remove();
  }, []);

  const money = (amount: number) => formatPrice(amount, salon?.currency ?? 'PLN', locale);
  const amount = own.trim() && salon ? typedAmount(own, salon.offer) : preset;
  const sender = from ?? known?.name?.trim().split(/\s+/)[0] ?? '';
  const gift = isGift
    ? { to: to.trim(), message: wish.trim() || null, from: sender.trim() || null }
    : null;
  const askName = known !== null && !known.name?.trim();

  function amountDone() {
    if (!salon) return;
    if (amount === null) {
      setAmountError(true);
      return;
    }
    go(isGift ? 'card' : 'pay');
  }
  function cardDone() {
    if (!to.trim()) return setToError(true);
    // Keep the approved signature stable even if clientContact finishes during a retry.
    setFrom(sender);
    go('pay');
  }

  async function order() {
    if (ordering.current || !salon || amount === null) return;
    if (askName && !buyer.trim()) return setBuyerError(true);
    const input = {
      slug: salon.slug,
      amountGrosze: amount,
      gift,
      ...(askName ? { buyerName: buyer.trim() } : {}),
    };
    // The same order sent again after a lost answer keeps its key, so it is made once.
    const body = JSON.stringify(input);
    if (attempt.current?.body !== body) attempt.current = { body, key: newRequestKey() };
    ordering.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const made = await withNetworkTimeout(api.orderVoucher(input, attempt.current.key));
      if (
        typeof made?.id !== 'string' ||
        !made.id.trim() ||
        made.status !== 'waiting' ||
        !Number.isSafeInteger(made.number) ||
        made.number < 1000 ||
        made.number > 999999 ||
        made.amountGrosze !== amount ||
        made.currency !== salon.currency ||
        typeof made.salonName !== 'string' ||
        !made.salonName.trim() ||
        typeof made.expiresDate !== 'string' ||
        !Number.isFinite(parseInstant(`${made.expiresDate}T00:00:00Z`))
      )
        throw new TypeError('Incomplete voucher order');
      if (live.current) props.onOrdered(made);
    } catch (cause) {
      if (!live.current) return;
      if (!api.signedIn) return props.onSessionEnded();
      const code = cause instanceof ApiError ? cause.code : undefined;
      if (code === 'VOUCHER_NAME_REQUIRED') {
        setKnown({ name: null });
        setBuyerError(true);
      } else {
        setFailure({ cause });
      }
    } finally {
      ordering.current = false;
      if (live.current) setBusy(false);
    }
  }

  function orderFeedback(cause: unknown) {
    const code = cause instanceof ApiError ? cause.code : undefined;
    return {
      message:
        code === 'VOUCHER_ORDERS_LIMIT'
          ? words.limit
          : code === 'VOUCHER_AMOUNT'
            ? words.notOffered
            : cause instanceof ApiError && cause.status === 404
              ? words.notSelling
              : errorText(cause, t),
      ...(isNetworkError(cause) ? { retry: order } : {}),
    };
  }

  const title = {
    salon: words.pickSalon,
    amount: words.title,
    card: words.card,
    pay: words.pay,
  }[step];
  const backLabel =
    step === 'salon'
      ? t.bonuses.tab
      : step === 'amount'
        ? (props.salon?.name ?? words.pickSalon)
        : words.back;
  const steps: Step[] = isGift ? ['amount', 'card', 'pay'] : ['amount', 'pay'];
  const reached = steps.indexOf(step) + 1;

  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.back}>
        <Button kind="link" label={`‹ ${backLabel}`} a11yLabel={backLabel} onPress={back} />
      </View>
      <Heading>{title}</Heading>
      {step !== 'salon' ? (
        <View
          role="progressbar"
          aria-label={title}
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={reached}
          style={styles.steps}
        >
          {steps.map((s, i) => (
            <View key={s} style={[styles.bar, i < reached && { backgroundColor: colors.ink }]} />
          ))}
        </View>
      ) : null}

      {step === 'salon' ? (
        <SalonPicker
          api={api}
          t={t}
          locale={locale}
          onSessionEnded={props.onSessionEnded}
          onPick={(picked) => {
            setSalon(picked);
            if (picked.slug !== salon?.slug || picked.currency !== salon.currency) {
              setPreset(firstChoice(picked));
              setOwn('');
              setAmountError(false);
            } else if (preset === null || !picked.offer.presetsGrosze.includes(preset)) {
              setPreset(firstChoice(picked));
            }
            go('amount');
          }}
        />
      ) : null}

      {salon && (step === 'amount' || step === 'card') ? (
        <GiftCard
          locale={locale}
          salonName={salon.name}
          amountGrosze={amount}
          currency={salon.currency}
          gift={step === 'card' ? gift : null}
        />
      ) : null}

      {salon && step === 'amount' ? (
        <>
          <Section title={words.amount}>
            <View role="group" aria-label={words.amount} style={styles.amounts}>
              {salon.offer.presetsGrosze.map((value) => (
                <Choice
                  key={value}
                  label={money(value)}
                  selected={!own.trim() && preset === value}
                  onPress={() => {
                    setPreset(value);
                    setOwn('');
                    setAmountError(false);
                  }}
                />
              ))}
            </View>
            <FieldInput
              accessibilityLabel={words.otherAmount}
              placeholder={words.otherAmount}
              placeholderTextColor={colors.muted}
              keyboardType="number-pad"
              maxLength={8}
              value={own}
              onChangeText={(value) => {
                setOwn(value);
                setAmountError(false);
              }}
              error={
                amountError
                  ? fill(words.amountRange, {
                      min: money(salon.offer.minGrosze),
                      max: money(salon.offer.maxGrosze),
                    })
                  : undefined
              }
              style={styles.input}
            />
          </Section>
          <Section title={words.forWhom}>
            <View role="group" aria-label={words.forWhom} style={styles.whom}>
              <Choice
                quiet
                label={words.self}
                selected={!isGift}
                onPress={() => setIsGift(false)}
              />
              <Choice
                quiet
                label={words.asGift}
                selected={isGift}
                onPress={() => setIsGift(true)}
              />
            </View>
          </Section>
          <Button label={words.next} onPress={amountDone} />
        </>
      ) : null}

      {step === 'card' ? (
        <>
          <Field
            label={words.to}
            value={to}
            maxLength={60}
            error={toError ? words.needTo : undefined}
            onChangeText={(value) => {
              setTo(value);
              setToError(false);
            }}
          />
          <Field label={words.wish} value={wish} maxLength={200} onChangeText={setWish} />
          <Field label={words.from} value={sender} maxLength={60} onChangeText={setFrom} />
          <Button label={words.next} onPress={cardDone} />
        </>
      ) : null}

      {salon && amount !== null && step === 'pay' ? (
        <>
          <Card>
            <Row first name={words.title} value={money(amount)} />
            <Row name={words.salon} value={salon.name} />
            <Row name={words.forWhom} value={gift?.to || words.forMe} />
            <Row
              name={words.valid}
              value={
                salon.offer.validMonths === null
                  ? usCardWords[locale].noExpiration
                  : fill(words.months, { count: String(salon.offer.validMonths) })
              }
            />
          </Card>
          {signedIn ? (
            <>
              <Card>
                <View style={styles.method}>
                  <View aria-hidden style={styles.radio} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={styles.strong}>{words.inSalon}</Text>
                    <Text style={styles.muted}>{waysToPay(words.inSalonHint, salon.currency)}</Text>
                  </View>
                </View>
              </Card>
              {askName ? (
                <Field
                  label={words.yourName}
                  value={buyer}
                  maxLength={80}
                  error={buyerError ? words.needName : undefined}
                  onChangeText={(value) => {
                    setBuyer(value);
                    setBuyerError(false);
                  }}
                />
              ) : null}
              <FormFeedback
                failure={failure && orderFeedback(failure.cause)}
                retryLabel={t.retry}
                busy={busy}
              />
              <Button
                label={fill(words.order, { amount: money(amount) })}
                busy={busy}
                onPress={() => void order()}
              />
            </>
          ) : (
            <SignInForm booking api={api} t={t} locale={locale} onSignedIn={props.onSignedIn} />
          )}
        </>
      ) : null}
    </ScrollView>
  );
}

/** The second button, as on the approved picture; the only one when there is one. */
const firstChoice = ({ offer }: VoucherSalon) => offer.presetsGrosze[1] ?? offer.presetsGrosze[0]!;

function usableSalon(row: SalonRow) {
  const offer = row?.offer;
  return (
    typeof row?.visited === 'boolean' &&
    typeof row.slug === 'string' &&
    row.slug.trim() &&
    typeof row.name === 'string' &&
    row.name.trim() &&
    typeof row.currency === 'string' &&
    /^[A-Z]{3}$/.test(row.currency) &&
    Array.isArray(offer?.presetsGrosze) &&
    offer.presetsGrosze.length > 0 &&
    offer.presetsGrosze.every((value) => Number.isSafeInteger(value) && value > 0) &&
    Number.isSafeInteger(offer.minGrosze) &&
    offer.minGrosze > 0 &&
    Number.isSafeInteger(offer.maxGrosze) &&
    offer.maxGrosze >= offer.minGrosze &&
    (offer.validMonths === null ||
      (Number.isSafeInteger(offer.validMonths) && offer.validMonths > 0))
  );
}

function SalonPicker(props: {
  api: ClientApi;
  t: Dictionary;
  locale: Locale;
  onPick: (salon: VoucherSalon) => void;
  onSessionEnded: () => void;
}) {
  const { api, t, locale } = props;
  const words = buyWords[locale];
  const [items, setItems] = useState<SalonRow[] | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const ended = useEffectEvent(props.onSessionEnded);
  useEffect(() => {
    let live = true;
    setFailure(null);
    withNetworkTimeout(api.voucherSalons()).then(
      (list) => {
        if (!live) return;
        const rows = Array.isArray(list?.items) ? list.items.filter(usableSalon) : null;
        if (!rows || (!rows.length && list.items.length)) {
          setFailure(new TypeError('Incomplete voucher salons'));
        } else setItems(rows);
      },
      (cause: unknown) => {
        if (!live) return;
        if (!api.signedIn) ended();
        else setFailure(cause);
      },
    );
    return () => {
      live = false;
    };
  }, [api, attempt]);
  if (failure)
    return (
      <View style={{ gap: 12 }}>
        <ErrorText>{errorText(failure, t)}</ErrorText>
        <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
      </View>
    );
  if (!items) return <LoadingCards label={t.loading} />;
  if (!items.length)
    return (
      <Text role="status" style={styles.muted}>
        {words.noSalons}
      </Text>
    );
  return [true, false].map((visited) => {
    const rows = items.filter((item) => item.visited === visited);
    if (!rows.length) return null;
    const title = visited ? words.visited : words.favorites;
    return (
      <View key={title} role="group" aria-label={title} style={{ gap: 10 }}>
        <Text style={styles.muted}>{title}</Text>
        {rows.map((item) => {
          const info = [
            Number.isFinite(item.rating) &&
              item.rating !== null &&
              `★ ${new Intl.NumberFormat(LOCALE_TAGS[locale], {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              }).format(item.rating)}`,
            typeof item.city === 'string' && item.city,
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <Pressable
              key={item.slug}
              accessibilityRole="button"
              accessibilityLabel={[item.name, info].filter(Boolean).join(', ')}
              onPress={() => props.onPick(item)}
              style={styles.salon}
            >
              <View aria-hidden style={styles.tile}>
                <Text allowFontScaling={false} style={styles.letter}>
                  {item.name.slice(0, 1).toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.strong}>{item.name}</Text>
                <Text style={styles.muted}>{info}</Text>
              </View>
              <Text aria-hidden style={styles.chevron}>
                ›
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  });
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <Text role="heading" aria-level={2} style={styles.section}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Choice(props: {
  label: string;
  selected: boolean;
  /** On the grey track, without its own frame. */
  quiet?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      aria-pressed={props.selected}
      onPress={props.onPress}
      style={[
        styles.choice,
        props.quiet && { borderWidth: 0, backgroundColor: 'transparent' },
        props.selected && { backgroundColor: colors.accent, borderColor: colors.accentEdge },
      ]}
    >
      <Text style={[styles.choiceText, props.selected && { color: colors.onAccent }]}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function Field({ label, ...input }: { label: string; error?: string } & TextInputProps) {
  return (
    <View style={{ gap: 6 }}>
      <Text aria-hidden style={styles.muted}>
        {label}
      </Text>
      <FieldInput
        {...input}
        error={input.error || undefined}
        accessibilityLabel={label}
        style={styles.input}
      />
    </View>
  );
}

function Row(props: { name: string; value: string; first?: boolean }) {
  const large = useLargeText();
  return (
    <View
      style={[
        styles.row,
        !props.first && styles.line,
        large && { flexDirection: 'column', gap: 2 },
      ]}
    >
      <Text style={styles.rowName}>{props.name}</Text>
      <Text style={[styles.rowValue, large && { textAlign: 'left' }]}>{props.value}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { padding: 20, paddingBottom: 48, gap: 16 },
  back: { alignItems: 'flex-start', marginLeft: -8, marginBottom: -12 },
  steps: { flexDirection: 'row', gap: 6 },
  bar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.line },
  section: { ...wrapText, fontSize: 18, fontWeight: '700', color: colors.ink },
  amounts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  whom: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 4,
    borderRadius: 14,
    backgroundColor: colors.soft,
  },
  choice: {
    minHeight: 44,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 68,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.card,
  },
  choiceText: {
    maxWidth: '100%',
    color: colors.ink,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.field,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: colors.card,
    color: colors.ink,
    fontSize: 17,
  },
  muted: { ...wrapText, color: colors.muted, fontSize: 14, lineHeight: 20 },
  strong: { ...wrapText, color: colors.ink, fontSize: 16, fontWeight: '700' },
  method: { flexDirection: 'row', gap: 12 },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 7,
    borderColor: colors.accent,
    backgroundColor: colors.card,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 10 },
  line: { borderTopWidth: 1, borderTopColor: colors.line },
  rowName: { ...wrapText, maxWidth: '50%', color: colors.ink, fontSize: 15 },
  rowValue: {
    ...wrapText,
    flexShrink: 1,
    minWidth: 0,
    color: colors.ink,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'right',
  },
  salon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    backgroundColor: colors.card,
  },
  tile: {
    width: 52,
    height: 52,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  letter: { color: colors.onAccent, fontSize: 20, fontWeight: '700' },
  chevron: { color: colors.muted, fontSize: 22 },
}));
