import { usPhone } from '../phone';
import { clockText } from '../american';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { BackHandler, type ScrollViewInstance, Text, TextInput, View } from 'react-native';
import {
  ApiError,
  type BusinessApi,
  type CounterProduct,
  type CounterSale,
  type CounterVisit,
  type CustomerList,
  type Locale,
  type StaffList,
} from '../api';
import { splitVoucher, visitMoney } from '../checkout';
import { clientInitials } from '../clients';
import {
  cartLines,
  cartTotal,
  changeCount,
  foundBuyer,
  keepChoice,
  mayAdd,
  saleBody,
  saleProblem,
  STREET,
  submission,
  visitBuyer,
  type Buyer,
  type Cart,
  type PayChoice,
  type Submission,
} from '../counterSale';
import { timeIn } from '../day';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { fill, type Dictionary } from '../i18n';
import { screenRead } from '../network';
import { byCode } from '../scan';
import { pluralForm } from '../plural';
import { taxOf } from '../salesTax';
import { useTabPage } from '../tabPage';
import { Button, Card, colors, ErrorText, Heading, Pressable } from '../ui';
import { typedVoucher, voucherRefusal } from '../vouchers';
import { CounterProductList, saleStyles } from './CounterProductList';
import { counterSaleWords, productCount } from './counterSaleWords';
import { LoadingSkeleton, withNetworkTimeout } from './HistoryScreen';
import { ProductScanner } from './ProductScanner';
import { invalidateSaleStock } from './ProductSalesSection';
import { offeredMethods } from '../payment';
import type { SalonChoice } from './SalonsScreen';
import { salesTaxWords } from './salesTaxWords';
import { taxLabel } from './taxLines';
import { useCounterProducts } from './useCounterProducts';
import { VisitActionLayout } from './VisitActionLayout';
import { VisitCorrectionDialog } from './VisitCards';
import { type RestMethod, useVoucherBalance, VoucherSplit } from './VoucherSplit';
import { themedStyles } from '../theme';

type Step = 'products' | 'buyer' | 'payment' | 'done' | 'cancelled';
const ALL_METHODS = ['cash', 'card', 'blik'] as const;

/**
 * "Sprzedaż": products, who buys (a specialist always says it), the payment and the result.
 * What a sale means for the commission is decided by the server; the notes here only say it.
 */
export function CounterSaleScreen(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  mayFindClients: boolean;
  /** Sold from the card of a visit: the buyer is known. */
  buyer?: Extract<Buyer, { kind: 'visit' }> & { staffId?: string };
  onBack: () => void;
}) {
  const { api, t, locale, salon, onBack } = props;
  const { orgId, locationId, currency } = salon;
  const manages = salon.role !== 'staff';
  const w = counterSaleWords[locale];
  const money = (grosze: number) => visitMoney(grosze, currency, locale, true);
  const { products, error: loadError, load } = useCounterProducts(api, t, salon);
  const [step, setStep] = useState<Step>('products');
  const [cart, setCart] = useState<Cart>({});
  const [buyer, setBuyer] = useState<Buyer>(props.buyer ?? STREET);
  const [method, setMethod] = useState<PayChoice | null>(props.buyer?.onBill ? 'onBill' : null);
  const [code, setCode] = useState('');
  const [rest, setRest] = useState<RestMethod>();
  const [refusal, setRefusal] = useState('');
  const codeErrorId = useId();
  const [sellerId, setSellerId] = useState<string | null>(
    manages ? (props.buyer?.staffId ?? null) : null,
  );
  const [staff, setStaff] = useState<StaffList>([]);
  const [error, setError] = useState('');
  const paymentScroll = useRef<ScrollViewInstance>(null);
  const [sold, setSold] = useState<CounterSale | null>(null);
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState<'sale' | 'retry' | 'cancel' | null>(null);
  const busy = pending !== null;
  // A sale without an answer stays known after leaving the screen, so it is repeated, not redone.
  const [unconfirmed, setUnconfirmed] = useFormDraft<Submission | null>(
    'counterSale.unconfirmed',
    null,
  );
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!manages) return;
    const controller = screenRead(() => void read());
    async function read() {
      try {
        const list = await api.staff(orgId, locationId);
        if (!controller.signal.aborted) setStaff(list.filter((person) => person.active));
      } catch {
        // Without the list the sale can still be the salon's.
      }
    }
    void read();
    return () => controller.abort();
  }, [api, manages, orgId, locationId]);

  const back = (): void => {
    if (busy) return;
    setError('');
    if (unconfirmed || step === 'products' || step === 'done' || step === 'cancelled') onBack();
    else if (step === 'buyer') setStep(manages ? 'payment' : 'products');
    else setStep(manages || props.buyer ? 'products' : 'buyer');
  };
  const goBack = useRef(back);
  useEffect(() => {
    goBack.current = back;
  });
  const active = useTabPage();
  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack.current();
      return true;
    });
    return () => sub.remove();
  }, [active]);

  // A retry can finish after the original refresh has already returned.
  useEffect(() => {
    if (products) setCart((current) => keepChoice(current, products));
  }, [products]);

  const lines = products ? cartLines(cart, products) : [];
  const total = cartTotal(lines);
  const percent = method === 'onBill' ? undefined : products?.salesTaxPercent;
  const tax = percent === undefined ? 0 : taxOf(total.amountGrosze, percent);
  const toPay = total.amountGrosze + tax;

  const byVoucher = step === 'payment' && method === 'voucher';
  const balance = useVoucherBalance({
    api,
    salon,
    visitId: null,
    code: byVoucher && (!unconfirmed || pending === 'sale') ? code : '',
    t,
    refusal,
  });
  const split =
    byVoucher && balance.balanceGrosze !== undefined
      ? splitVoucher(balance.balanceGrosze, toPay, toPay)
      : undefined;
  const codeError = balance.error || refusal;
  const codeField = (problem?: string) => (
    <>
      <Text style={saleStyles.bold}>{t.checkout.code}</Text>
      <TextInput
        accessibilityLabel={t.checkout.code}
        aria-invalid={!!problem}
        aria-describedby={problem ? codeErrorId : undefined}
        accessibilityHint={problem || undefined}
        autoCapitalize="characters"
        autoCorrect={false}
        editable={!busy}
        value={code}
        onChangeText={(value) => {
          setCode(value);
          setRest(undefined);
          setRefusal('');
          setError('');
        }}
        style={[saleStyles.input, !!problem && { borderColor: colors.danger }]}
      />
      {problem ? <ErrorText nativeID={codeErrorId}>! {problem}</ErrorText> : null}
    </>
  );

  function choose(next: Buyer) {
    setCode('');
    setRest(undefined);
    setRefusal('');
    setBuyer(next);
    const onBill = next.kind === 'visit' && next.onBill;
    setMethod((current) => (onBill ? 'onBill' : current === 'onBill' ? null : current));
    setError('');
    setStep('payment');
  }

  async function send(request: Submission) {
    setPending(unconfirmed ? 'retry' : 'sale');
    setError('');
    setRefusal('');
    // Keep the key and the split after a restart, without saving a redeemable code to storage.
    const { voucherCode: _, ...body } = request.body;
    setUnconfirmed({ key: request.key, body });
    try {
      const sale = await withNetworkTimeout(
        api.sellOverCounter(orgId, locationId, request.body, request.key),
      );
      invalidateSaleStock(salon, true);
      setUnconfirmed(null);
      if (!alive.current) return;
      setSold(sale);
      setStep('done');
    } catch (cause) {
      const problem = saleProblem(cause);
      if (problem === 'unconfirmed') return;
      if (
        unconfirmed?.body.paymentMethod === 'voucher' &&
        cause instanceof ApiError &&
        cause.code === 'IDEMPOTENCY_KEY_REUSED'
      ) {
        setError(t.checkout.invalidVoucher);
        return;
      }
      setUnconfirmed(null);
      if (!alive.current) return;
      const refused =
        cause instanceof ApiError && cause.status === 429
          ? t.error.tooMany
          : voucherRefusal(cause, t);
      if (refused && byVoucher) {
        setRest(undefined);
        setRefusal(refused);
      } else if (problem === 'changed') {
        void load(true);
        setError(w.changed);
        setStep('products');
      } else if (problem === 'visitPaid') {
        setBuyer((current) => (current.kind === 'visit' ? { ...current, onBill: false } : current));
        setMethod(null);
        setError(w.visitPaid);
        setStep('payment');
      } else setError(refused || errorText(cause, t) || t.error.network);
    } finally {
      if (alive.current) setPending(null);
    }
  }

  async function cancel() {
    if (!sold) return;
    setPending('cancel');
    setError('');
    try {
      if (sold.id) await withNetworkTimeout(api.cancelCounterSale(orgId, locationId, sold.id));
      else
        for (const line of sold.lines)
          await withNetworkTimeout(
            api.removeProductSale(orgId, locationId, sold.appointmentId!, line.saleId),
          ).catch((cause: unknown) => {
            // Already taken off, by an earlier try or by somebody else.
            if (!(cause instanceof ApiError && cause.status === 404)) throw cause;
          });
      invalidateSaleStock(salon, true);
      if (!alive.current) return;
      setAsking(false);
      setStep('cancelled');
    } catch (cause) {
      if (alive.current)
        setError(
          cause instanceof ApiError && cause.code === 'DAY_CLOSED'
            ? w.dayClosed
            : voucherRefusal(cause, t) || errorText(cause, t) || t.error.network,
        );
    } finally {
      if (alive.current) setPending(null);
    }
  }

  function startAgain() {
    setCart({});
    setCode('');
    setRest(undefined);
    setRefusal('');
    setBuyer(props.buyer ?? STREET);
    setMethod(props.buyer?.onBill ? 'onBill' : null);
    setSellerId(manages ? (props.buyer?.staffId ?? null) : null);
    setSold(null);
    setError('');
    setStep('products');
    void load(true);
  }

  // While the first answer is awaited the payment stays on the screen.
  if (unconfirmed && pending !== 'sale') {
    // The first attempt may already have spent the balance. Replay it without checking again.
    const retryVoucher = unconfirmed.body.paymentMethod === 'voucher';
    const voucherCode = retryVoucher ? typedVoucher(code) : undefined;
    return (
      <VisitActionLayout
        contentStyle={saleStyles.screen}
        action={
          <Button
            label={w.repeat}
            busy={busy}
            disabled={retryVoucher && !voucherCode}
            onPress={() =>
              send(
                voucherCode
                  ? { ...unconfirmed, body: { ...unconfirmed.body, voucherCode } }
                  : unconfirmed,
              )
            }
          />
        }
      >
        <BackLink label={w.back} onPress={back} />
        <Heading>{w.unconfirmedTitle}</Heading>
        <Text role="alert" style={styles.text}>
          {w.unconfirmed}
        </Text>
        {retryVoucher
          ? codeField(error || (voucherCode === null ? t.vouchers.notFound : undefined))
          : null}
        <Button
          kind="link"
          label={w.discard}
          disabled={busy}
          onPress={() => {
            setUnconfirmed(null);
            startAgain();
          }}
        />
      </VisitActionLayout>
    );
  }

  if (step === 'cancelled' || (step === 'done' && sold)) {
    const undone = step === 'cancelled';
    const pieces = sold?.lines.reduce((sum, line) => sum + line.quantity, 0) ?? 0;
    const names = t.visit.paymentMethods;
    return (
      <VisitActionLayout contentStyle={styles.done} action={null}>
        {undone ? null : (
          <View style={styles.check} aria-hidden>
            <Text style={styles.checkMark}>✓</Text>
          </View>
        )}
        <Text role="heading" accessibilityLiveRegion="polite" style={styles.doneTitle}>
          {undone
            ? w.cancelled
            : fill(sold!.id ? w.done : w.added, { amount: money(sold!.totalGrosze) })}
        </Text>
        {undone ? null : (
          <>
            <Text style={[saleStyles.muted, styles.center]}>
              {[
                fill(productCount[locale][pluralForm(locale, pieces)], { n: String(pieces) }),
                sold!.paymentMethod === null
                  ? w.withVisit
                  : sold!.paymentMethod === 'voucher'
                    ? t.checkout.voucher
                    : sold!.paymentMethod === 'blik'
                      ? names.blik
                      : names[sold!.paymentMethod].toLocaleLowerCase(),
                sold!.sellerName ?? w.salon.toLocaleLowerCase(),
              ].join(' · ')}
            </Text>
            {sold!.restMethod && sold!.voucherGrosze ? (
              <Card>
                <SaleLine first label={t.checkout.voucher} value={money(sold!.voucherGrosze)} />
                <SaleLine
                  label={names[sold!.restMethod]}
                  value={money(sold!.totalGrosze - sold!.voucherGrosze)}
                />
              </Card>
            ) : null}
            <Card>
              {sold!.lines.map((line, index) => (
                <SaleLine
                  key={line.saleId}
                  first={index === 0}
                  label={line.name}
                  value={
                    line.remaining === null ? '' : fill(w.remaining, { n: String(line.remaining) })
                  }
                />
              ))}
              {sold!.salesTaxGrosze ? (
                <SaleLine label={salesTaxWords[locale].title} value={money(sold!.salesTaxGrosze)} />
              ) : null}
            </Card>
          </>
        )}
        <Button label={w.ready} disabled={busy} onPress={onBack} />
        <Button kind="secondary" label={w.again} disabled={busy} onPress={startAgain} />
        {undone ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={w.cancel}
            disabled={busy}
            onPress={() => {
              setError('');
              setAsking(true);
            }}
            style={styles.cancel}
          >
            <Text style={styles.cancelText}>{w.cancel}</Text>
          </Pressable>
        )}
        {asking ? (
          <VisitCorrectionDialog
            title={w.cancelAsk}
            text={
              sold!.voucherGrosze
                ? fill(t.vouchers.undoAsk, { amount: money(sold!.voucherGrosze) })
                : sold!.id
                  ? w.cancelText
                  : w.cancelBillText
            }
            no={w.keep}
            yes={w.cancel}
            busy={busy}
            error={error || undefined}
            onNo={() => setAsking(false)}
            onYes={() => void cancel()}
          />
        ) : null}
      </VisitActionLayout>
    );
  }

  if (step === 'buyer')
    return (
      <BuyerStep
        {...props}
        manages={manages}
        summary={lines
          .map(({ product, quantity }) =>
            quantity > 1 ? `${product.name} × ${quantity}` : product.name,
          )
          .concat(money(total.amountGrosze))
          .join(' · ')}
        onBack={back}
        onChoose={choose}
      />
    );

  if (step === 'payment') {
    const onBill = method === 'onBill';
    // On the bill of a visit the tax is counted with the whole bill, at its checkout.
    const ways = offeredMethods(ALL_METHODS);
    const choices: PayChoice[] =
      buyer.kind === 'visit' && buyer.onBill ? ['onBill', ...ways] : [...ways];
    if (total.amountGrosze > 0) choices.push('voucher');
    const invalid = byVoucher && (!split?.voucher || (split.rest > 0 && !rest));
    return (
      <VisitActionLayout
        contentStyle={saleStyles.screen}
        scrollRef={paymentScroll}
        scrollableAction
        action={
          <Button
            label={fill(onBill ? w.addToBill : w.sell, { amount: money(toPay) })}
            disabled={!method || lines.length === 0 || invalid}
            busy={busy}
            onPress={() => {
              if (!method || invalid) return;
              const body = saleBody(
                lines,
                buyer,
                method,
                sellerId,
                manages,
                percent === undefined ? undefined : toPay,
              );
              if (split) {
                body.voucherCode = typedVoucher(code)!;
                body.voucherGrosze = split.voucher;
                if (split.rest) body.restMethod = rest;
              }
              return send(submission(body));
            }}
          />
        }
      >
        <BackLink label={w.back} onPress={back} />
        <Heading>{w.payment}</Heading>
        <Card>
          {lines.map(({ product, quantity, totalGrosze }, index) => (
            <SaleLine
              key={product.id}
              first={index === 0}
              label={quantity > 1 ? `${product.name} × ${quantity}` : product.name}
              value={money(totalGrosze)}
            />
          ))}
          {percent && tax ? (
            <SaleLine label={taxLabel(percent, locale)} value={money(tax)} />
          ) : null}
          {lines.length > 1 || tax ? (
            <SaleLine label={w.total} value={money(toPay)} strong />
          ) : null}
          {manages && !props.buyer ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${w.buyer}: ${buyer.kind === 'street' ? w.street : buyer.name}`}
              disabled={busy}
              onPress={() => setStep('buyer')}
            >
              <SaleLine
                label={w.buyer}
                value={(buyer.kind === 'street' ? w.street : buyer.name) + ' ›'}
              />
            </Pressable>
          ) : (
            <SaleLine label={w.buyer} value={buyer.kind === 'street' ? w.street : buyer.name} />
          )}
        </Card>

        {manages && !onBill ? (
          <>
            <Text role="heading" style={saleStyles.section}>
              {w.seller}
            </Text>
            <View style={styles.chips}>
              {[{ id: null, displayName: w.salon }, ...staff].map((person) => {
                const on = person.id === sellerId;
                return (
                  <Pressable
                    key={person.id ?? 'salon'}
                    accessibilityRole="button"
                    accessibilityLabel={person.displayName}
                    accessibilityState={{ selected: on }}
                    disabled={busy}
                    onPress={() => setSellerId(person.id)}
                    style={[styles.chip, on && styles.on]}
                  >
                    <Text style={[styles.chipText, on && styles.onText]}>{person.displayName}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={saleStyles.muted}>
              {w.sellerHint}
              {buyer.kind === 'street' ? '' : ' ' + fill(w.keptOnly, { name: buyer.name })}
            </Text>
          </>
        ) : buyer.kind === 'visit' ? (
          <View style={[styles.note, styles.good]}>
            <Text style={[styles.noteTitle, styles.goodText]}>
              {manages ? fill(w.creditedTo, { name: buyer.staffName }) : w.credited}
            </Text>
            <Text style={styles.goodText}>{fill(w.kept, { name: buyer.name })}</Text>
          </View>
        ) : (
          <View style={styles.note}>
            <Text style={styles.noteTitle}>{w.salonSale}</Text>
            <Text style={saleStyles.muted}>
              {buyer.kind === 'client' ? fill(w.keptOnly, { name: buyer.name }) + ' ' : ''}
              {w.noCommission}
            </Text>
          </View>
        )}

        <Text role="heading" style={saleStyles.section}>
          {w.method}
        </Text>
        <View style={styles.methods}>
          {choices.map((id) => {
            const on = id === method;
            const label =
              id === 'onBill'
                ? w.onBill
                : id === 'voucher'
                  ? t.checkout.voucher
                  : t.visit.paymentMethods[id];
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected: on }}
                disabled={busy}
                onPress={() => {
                  if (id !== method) {
                    setCode('');
                    setRest(undefined);
                    setRefusal('');
                  }
                  setMethod(id);
                  setError('');
                }}
                style={[
                  styles.method,
                  (id === 'onBill' || id === 'voucher') && styles.wide,
                  on && styles.on,
                ]}
              >
                <Text style={[styles.methodText, on && styles.onText]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        {byVoucher ? (
          <>
            {codeField(codeError)}
            {balance.loading ? <Text style={saleStyles.muted}>{t.loading}</Text> : null}
            {split ? (
              <VoucherSplit
                t={t}
                locale={locale}
                currency={currency}
                balanceGrosze={balance.balanceGrosze!}
                split={split}
                method={rest}
                setMethod={setRest}
                disabled={busy}
              />
            ) : null}
          </>
        ) : null}
        {onBill ? <Text style={saleStyles.muted}>{w.onBillHint}</Text> : null}
        {error ? (
          <View
            accessibilityLiveRegion="assertive"
            onLayout={({ nativeEvent }) =>
              paymentScroll.current?.scrollTo({ y: nativeEvent.layout.y, animated: false })
            }
          >
            <ErrorText>{error}</ErrorText>
          </View>
        ) : null}
      </VisitActionLayout>
    );
  }

  return (
    <VisitActionLayout
      contentStyle={saleStyles.screen}
      error={error ? <ErrorText>{error}</ErrorText> : null}
      action={
        lines.length ? (
          <Button
            label={fill(w.next, {
              n: String(total.pieces),
              amount: money(total.amountGrosze),
            })}
            onPress={() => {
              setError('');
              setStep(manages || props.buyer ? 'payment' : 'buyer');
            }}
          />
        ) : error ? (
          <View />
        ) : null
      }
    >
      <BackLink label={props.buyer ? w.back : '‹ ' + t.shop.title} onPress={back} />
      <Heading>{w.title}</Heading>
      {loadError !== null ? (
        <>
          <ErrorText>{loadError}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => void load()} />
        </>
      ) : null}
      {products ? (
        <ProductScanner
          t={t}
          locale={locale}
          onScan={(code) => {
            const found = byCode(products, code);
            if (!found) return 'unknown';
            if (!mayAdd(cart, found)) return { text: `${found.name}: ${w.none}`, problem: true };
            setError('');
            setCart((current) => changeCount(current, found, 1));
            return { text: `${found.name}: ${(cart[found.id] ?? 0) + 1}` };
          }}
          add={
            manages
              ? {
                  api,
                  salon,
                  onSaved: () => {
                    invalidateSaleStock(salon, false);
                    void load();
                  },
                }
              : undefined
          }
        />
      ) : null}
      {products ? (
        <CounterProductList
          api={api}
          t={t}
          locale={locale}
          salon={salon}
          products={products}
          control={(product) => (
            <Stepper
              product={product}
              cart={cart}
              more={fill(w.more, { name: product.name })}
              less={fill(w.less, { name: product.name })}
              onChange={(change) => {
                setError('');
                setCart((current) => changeCount(current, product, change));
              }}
            />
          )}
        />
      ) : loadError === null ? (
        <LoadingSkeleton label={t.loading} />
      ) : null}
    </VisitActionLayout>
  );
}

/** Street, the clients of today and, for those who see the client list, anybody from it. */
function BuyerStep(props: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  timeZone: string;
  mayFindClients: boolean;
  manages: boolean;
  summary: string;
  onBack: () => void;
  onChoose: (buyer: Buyer) => void;
}) {
  const { api, t, salon, onChoose } = props;
  const { orgId, locationId } = salon;
  const w = counterSaleWords[props.locale];
  const [visits, setVisits] = useState<CounterVisit[] | null>(null);
  const [visitsError, setVisitsError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ search: string; rows: CustomerList } | null>(null);
  const searchErrorId = useId();
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [searchError, setSearchError] = useState('');
  useEffect(() => {
    const controller = screenRead(() => setAttempt((n) => n + 1));
    const { signal } = controller;
    withNetworkTimeout(api.counterClients(orgId, locationId, signal), signal).then(
      (list) => {
        if (signal.aborted) return;
        setVisits(list);
        setVisitsError(null);
      },
      (cause: unknown) => {
        if (!signal.aborted) setVisitsError(errorText(cause, t));
      },
    );
    return () => controller.abort();
  }, [api, orgId, locationId, attempt, t]);
  const wanted = search.trim();
  useEffect(() => {
    setFound(null);
    setSearchError('');
    if (wanted.length < 2) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      api
        .customers(orgId, wanted, 20, 0, '', 0, false, 0, false, false, false, 0, 'name', signal)
        .then(
          (rows) => {
            if (signal.aborted) return;
            setFound({ search: wanted, rows });
            setSearchError('');
          },
          (cause: unknown) => {
            if (!signal.aborted) setSearchError(errorText(cause, t) || t.error.network);
          },
        );
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, orgId, wanted, searchAttempt, t]);
  const results = found?.search === wanted ? found.rows : null;
  return (
    <VisitActionLayout contentStyle={saleStyles.screen} action={null}>
      <BackLink label={w.back} onPress={props.onBack} />
      <Heading>{w.buyerTitle}</Heading>
      <Text style={saleStyles.muted}>{props.summary}</Text>
      <BuyerRow mark="→" title={w.street} hint={w.streetHint} onPress={() => onChoose(STREET)} />
      {visitsError !== null ? (
        <>
          <ErrorText>{visitsError}</ErrorText>
          <Button kind="secondary" label={t.retry} onPress={() => setAttempt((n) => n + 1)} />
        </>
      ) : null}
      {visits?.length ? (
        <>
          <Text role="heading" style={saleStyles.section}>
            {props.manages ? w.today : w.mine}
          </Text>
          {visits.map((visit) => (
            <BuyerRow
              key={visit.appointmentId}
              mark={clientInitials(visit.name)}
              title={visit.name}
              hint={[
                clockText(timeIn(visit.start, props.timeZone)),
                visit.serviceName,
                ...(props.manages ? [visit.staffName] : []),
              ].join(' · ')}
              onPress={() => onChoose(visitBuyer(visit))}
            />
          ))}
        </>
      ) : null}
      {props.mayFindClients ? (
        <>
          <TextInput
            accessibilityLabel={w.find}
            accessibilityHint={searchError || undefined}
            aria-invalid={!!searchError}
            aria-describedby={searchError ? searchErrorId : undefined}
            placeholder={w.find}
            placeholderTextColor={colors.placeholder}
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            style={[saleStyles.input, !!searchError && { borderColor: colors.danger }]}
          />
          {searchError ? (
            <>
              <ErrorText nativeID={searchErrorId}>! {searchError}</ErrorText>
              <Button
                kind="secondary"
                label={t.retry}
                onPress={() => setSearchAttempt((n) => n + 1)}
              />
            </>
          ) : null}
          {wanted.length >= 2 && results?.length === 0 ? (
            <Text accessibilityLiveRegion="polite" style={saleStyles.muted}>
              {w.notFound}
            </Text>
          ) : null}
          {(wanted.length >= 2 ? (results ?? []) : []).map((client) => (
            <BuyerRow
              key={client.id}
              mark={clientInitials(client.name)}
              title={client.name}
              hint={usPhone(client.phone ?? '')}
              onPress={() => onChoose(foundBuyer(client, visits ?? []))}
            />
          ))}
        </>
      ) : null}
    </VisitActionLayout>
  );
}

function BuyerRow({
  mark,
  title,
  hint,
  onPress,
}: {
  mark: string;
  title: string;
  hint: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, hint].filter(Boolean).join(' · ')}
      onPress={onPress}
      style={({ pressed }) => [styles.buyer, pressed && { opacity: 0.6 }]}
    >
      <View style={styles.avatar} aria-hidden>
        <Text style={saleStyles.bold}>{mark}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={saleStyles.bold}>{title}</Text>
        {hint ? <Text style={saleStyles.muted}>{hint}</Text> : null}
      </View>
      <Text aria-hidden style={saleStyles.muted}>
        ›
      </Text>
    </Pressable>
  );
}

function Stepper({
  product,
  cart,
  more,
  less,
  onChange,
}: {
  product: CounterProduct;
  cart: Cart;
  more: string;
  less: string;
  onChange: (step: 1 | -1) => void;
}) {
  const count = cart[product.id] ?? 0;
  const room = mayAdd(cart, product);
  return (
    <View style={styles.stepper}>
      {count > 0 ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={less}
            onPress={() => onChange(-1)}
            style={styles.round}
          >
            <Text style={styles.sign}>−</Text>
          </Pressable>
          <Text accessibilityLiveRegion="polite" style={styles.count}>
            {count}
          </Text>
        </>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={more}
        accessibilityState={{ disabled: !room }}
        disabled={!room}
        onPress={() => onChange(1)}
        style={[styles.round, count > 0 && styles.on, !room && { opacity: 0.35 }]}
      >
        <Text style={[styles.sign, count > 0 && styles.onText]}>+</Text>
      </Pressable>
    </View>
  );
}

export function SaleLine({
  label,
  value,
  first,
  strong,
}: {
  label: string;
  value: string;
  first?: boolean;
  strong?: boolean;
}) {
  return (
    <View style={[styles.line, !first && saleStyles.divided]}>
      <Text style={[styles.text, styles.lineLabel, strong && saleStyles.bold]}>{label}</Text>
      <Text style={saleStyles.bold}>{value}</Text>
    </View>
  );
}

export function BackLink({ label, onPress }: { label: string; onPress: () => void }): ReactNode {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.back}
    >
      <Text style={styles.backText}>{label}</Text>
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  back: { alignSelf: 'flex-start', justifyContent: 'center' },
  backText: { fontSize: 16, fontWeight: '600', color: colors.ink },
  text: { fontSize: 16, color: colors.ink },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    minHeight: 44,
    paddingVertical: 8,
  },
  lineLabel: { flexGrow: 1, flexShrink: 1, flexBasis: 120, minWidth: 0 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto' },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sign: { fontSize: 20, fontWeight: '700', color: colors.ink },
  count: { minWidth: 20, textAlign: 'center', fontSize: 18, fontWeight: '700', color: colors.ink },
  on: { backgroundColor: colors.accent, borderColor: colors.accent },
  onText: { color: colors.onAccent },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    maxWidth: '100%',
  },
  chipText: { fontSize: 15, fontWeight: '600', color: colors.ink },
  note: { borderRadius: 14, padding: 14, gap: 2, backgroundColor: colors.soft },
  noteTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  good: { backgroundColor: colors.successSurface },
  goodText: { color: colors.successText, fontSize: 15 },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  method: {
    flexGrow: 1,
    flexBasis: 92,
    minHeight: 56,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  wide: { flexBasis: '100%' },
  methodText: { fontSize: 15, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  buyer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  avatar: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  done: {
    flexGrow: 1,
    padding: 16,
    paddingTop: 64,
    gap: 12,
    backgroundColor: colors.background,
  },
  check: {
    alignSelf: 'center',
    width: 66,
    height: 66,
    borderRadius: 33,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkMark: { color: colors.onAccent, fontSize: 30, fontWeight: '700' },
  doneTitle: { fontSize: 26, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  center: { textAlign: 'center', marginBottom: 8 },
  cancel: { alignItems: 'center', justifyContent: 'center', minHeight: 48 },
  cancelText: { color: colors.danger, fontSize: 16, fontWeight: '600' },
}));
