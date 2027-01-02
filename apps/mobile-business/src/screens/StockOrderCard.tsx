import { Fragment, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import {
  draftOf,
  orderedProducts,
  orderRequest,
  orderSuppliers,
  perWeek,
  startEdit,
  supplierKey,
  whyOrder,
  withTerms,
  type OrderBook,
  type OrderEdit,
  type OrderLine,
  type OrderPlan,
  type OrderStock,
  type SentOrder,
} from '../../../shared/orderDraft';
import { orderWords } from '../../../shared/orderWords';
import { ApiError, type BusinessApi, type Locale, type Product } from '../api';
import { formatPrice } from '../day';
import { errorText } from '../errors';
import { useFormDraft } from '../formDrafts';
import { FormField } from '../formFields';
import { FormView } from '../FormScrollView';
import { intlLocale } from '../american';
import { fill, type Dictionary } from '../i18n';
import { shareText } from '../share';
import { orderText } from '../stock';
import { themedStyles } from '../theme';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { orderShareTools } from './csvTools';
import { Labelled } from './DeliveryDetails';
import { withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';
import { StockGroup, StockRow } from './StockParts';

const NO_EDITS: Record<string, OrderEdit> = {};

export const sentOn = (order: Pick<SentOrder, 'sentAt'>, locale: Locale) =>
  new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short' }).format(
    new Date(order.sentAt!),
  );

/**
 * N75 "Zamówienie": what to order from each supplier and why, a draft the salon keeps, and what is
 * on the way. Nothing is bought or sent from here: a person shares the text and marks it as sent.
 */
export function StockOrderCard({
  api,
  t,
  locale,
  salon,
  products,
  stock,
  book,
  onBook,
  onReceive,
}: {
  api: BusinessApi;
  t: Dictionary;
  locale: Locale;
  salon: SalonChoice;
  products: readonly Product[];
  stock: OrderStock;
  book: OrderBook;
  onBook: (book: OrderBook) => void;
  onReceive: (order: SentOrder) => void;
}) {
  const p = t.products;
  const w = orderWords[locale];
  const [edits, setEdits] = useFormDraft(`order.${salon.orgId}.${salon.locationId}`, NO_EDITS);
  const [chosen, setChosen] = useState<string>();
  const [openLine, setOpenLine] = useState<string>();
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; error?: boolean }>();

  const suppliers = useMemo(
    () => orderSuppliers(products, stock, book, edits),
    [products, stock, book, edits],
  );
  const offered = suppliers.filter((x) => all || x.count > 0 || x.open);
  const current =
    offered.find((x) => x.key === chosen) ??
    offered[0] ??
    suppliers.find((x) => x.key) ??
    suppliers[0];
  if (!current) return null;
  const { key, plan } = current;
  const edit = edits[key] ?? startEdit(book, key);
  const draft = draftOf(book, key);
  const sent = book.orders.filter((x) => x.status === 'sent' && supplierKey(x.supplier) === key);
  const lines = plan.lines.filter((x) => all || x.listed);
  const pieces = (n: number) => fill(p.orderPieces, { n: String(n) });
  const change = (next: OrderEdit) => {
    setSaid(undefined);
    setEdits((now) => ({ ...now, [key]: next }));
  };
  const forget = () =>
    setEdits((now) => Object.fromEntries(Object.entries(now).filter(([k]) => k !== key)));
  const choose = (line: OrderLine, text: string) => {
    const pieces = { ...edit.pieces, [line.product.id]: text };
    change({ ...edit, pieces });
  };

  async function run(action: () => Promise<OrderBook>, done?: string) {
    setBusy(true);
    setSaid(undefined);
    setAsking(undefined);
    try {
      onBook(await withNetworkTimeout(action()));
      if (done) setSaid({ text: done });
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'STOCK_ORDER_CHANGED') {
        // Somebody else was faster: their numbers are shown, nothing is overwritten.
        setSaid({ text: w.changed, error: true });
        await withNetworkTimeout(api.stockOrders(salon.orgId, salon.locationId)).then(
          (next) => {
            forget();
            onBook(next);
          },
          () => undefined,
        );
      } else setSaid({ text: errorText(cause, t) || t.offline.title, error: true });
    } finally {
      setBusy(false);
    }
  }
  const save = async () => {
    const next = await api.saveStockOrder(
      salon.orgId,
      salon.locationId,
      orderRequest(plan, edit, current.name),
    );
    forget();
    return next;
  };
  const markSent = async () => {
    const saved = await save();
    onBook(saved);
    const mine = draftOf(saved, key)!;
    return api.stockOrderSent(salon.orgId, salon.locationId, mine.id, mine.version);
  };
  const close = (id: string) => () => api.closeStockOrder(salon.orgId, salon.locationId, id);
  const share = (plans: OrderPlan<Product>[]) => {
    setSaid(undefined);
    const ordered = orderedProducts(plans);
    const labels = { title: p.orderTitle, noSupplier: p.toOrderNoSupplier, pieces: p.orderPieces };
    const message = orderText(ordered.products, stock.sold30, labels, ordered.pieces);
    void shareText({ title: p.orderTitle, message }, orderShareTools()).then((result) => {
      if (result === 'copied') setSaid({ text: p.orderCopied });
      if (result === 'failed') setSaid({ text: p.orderFailed, error: true });
    });
  };
  const range = (min: number, max: number) => fill(w.range, { min: String(min), max: String(max) });
  /** "Na pewno?" under the button itself. */
  const closing = (id: string, label: string, question: string) =>
    asking === id ? (
      <View style={{ gap: 8 }} role="group" accessibilityLabel={question}>
        <Text style={styles.text}>{question}</Text>
        <View style={styles.buttons}>
          <Button label={label} disabled={busy} onPress={() => void run(close(id))} />
          <Button kind="secondary" label={p.cancel} onPress={() => setAsking(undefined)} />
        </View>
      </View>
    ) : (
      <Button kind="secondary" label={label} disabled={busy} onPress={() => setAsking(id)} />
    );

  return (
    <View style={{ gap: 10 }} testID="order-card">
      {offered.length > 1 || current.name ? (
        <View role="group" accessibilityLabel={p.supplier} style={styles.chips}>
          {(offered.length ? offered : [current]).map((x) => (
            <Pressable
              key={x.key}
              accessibilityRole="button"
              accessibilityState={{ selected: x.key === key }}
              aria-pressed={x.key === key}
              onPress={() => {
                setChosen(x.key);
                setOpenLine(undefined);
                setAsking(undefined);
                setSaid(undefined);
              }}
              style={[styles.chip, x.key === key && styles.chosen]}
            >
              <Text style={[styles.chipText, x.key === key && { color: colors.onAccent }]}>
                {(x.name || p.toOrderNoSupplier) + (x.count ? ` · ${x.count}` : '')}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {lines.length ? (
        <StockGroup>
          {lines.map((line, i) => {
            const { product: x, suggested, onWay } = line;
            const open = openLine === x.id;
            const left = [
              ...(x.stockQuantity === null ? [] : [fill(w.left, { n: String(x.stockQuantity) })]),
              ...(line.gone ? [fill(w.pace, { n: perWeek(line.gone) })] : []),
              ...(onWay ? [fill(w.way, { n: String(onWay) })] : []),
              ...(onWay && !suggested ? [w.enough] : []),
            ].join(' · ');
            return (
              <Fragment key={x.id}>
                <StockRow
                  testID={`order-${x.id}`}
                  last={open || i === lines.length - 1}
                  label={x.name}
                  sub={left}
                  value={line.quantity ? pieces(line.quantity) : line.text === '' ? '—' : line.text}
                  warn={line.quantity === undefined || line.packWrong}
                  expanded={open}
                  onPress={() => setOpenLine(open ? undefined : x.id)}
                />
                {open ? (
                  <FormView
                    style={[styles.panel, i < lines.length - 1 && styles.line]}
                    testID={`order-why-${x.id}`}
                  >
                    {x.stockQuantity !== null ? (
                      <View style={styles.why}>
                        <Text style={styles.name}>{fill(w.why, { n: String(suggested) })}</Text>
                        <Text style={styles.muted}>{whyOrder(line, plan, w)}</Text>
                      </View>
                    ) : null}
                    <View style={styles.fields}>
                      <Labelled
                        label={w.quantity}
                        hint={
                          line.quantity !== suggested
                            ? fill(w.suggest, { n: String(suggested) })
                            : undefined
                        }
                      >
                        <FormField
                          accessibilityLabel={`${w.quantity} — ${x.name}`}
                          error={line.quantity === undefined ? range(0, 100_000) : undefined}
                          editable={!busy}
                          keyboardType="number-pad"
                          maxLength={6}
                          value={line.text}
                          onChangeText={(text) => choose(line, text)}
                          style={styles.input}
                        />
                      </Labelled>
                      <Labelled label={w.pack}>
                        <FormField
                          accessibilityLabel={`${w.pack} — ${x.name}`}
                          error={line.packWrong ? range(1, 100_000) : undefined}
                          editable={!busy}
                          keyboardType="number-pad"
                          maxLength={6}
                          placeholder="—"
                          placeholderTextColor={colors.placeholder}
                          value={line.packText}
                          onChangeText={(text) =>
                            change(withTerms(edit, plan, {}, { productId: x.id, text }))
                          }
                          style={styles.input}
                        />
                      </Labelled>
                    </View>
                  </FormView>
                ) : null}
              </Fragment>
            );
          })}
        </StockGroup>
      ) : null}
      {!all && plan.lines.length > lines.length ? (
        <Button kind="secondary" label={w.showAll} onPress={() => setAll(true)} />
      ) : null}
      {lines.length ? (
        <>
          <FormView style={styles.fields}>
            <Labelled label={w.lead}>
              <FormField
                accessibilityLabel={w.lead}
                error={plan.lead === undefined ? range(0, 365) : undefined}
                editable={!busy}
                keyboardType="number-pad"
                maxLength={3}
                value={edit.lead}
                onChangeText={(lead) => change(withTerms(edit, plan, { lead }))}
                style={styles.input}
              />
            </Labelled>
            <Labelled label={w.reserve}>
              <FormField
                accessibilityLabel={w.reserve}
                error={plan.reserve === undefined ? range(0, 52) : undefined}
                editable={!busy}
                keyboardType="number-pad"
                maxLength={2}
                value={edit.reserve}
                onChangeText={(reserve) => change(withTerms(edit, plan, { reserve }))}
                style={styles.input}
              />
            </Labelled>
          </FormView>
          <StockGroup>
            <StockRow
              last
              testID="order-total"
              label={w.total}
              sub={[
                w.prices,
                ...(plan.withoutPrice ? [fill(w.noPrice, { n: String(plan.withoutPrice) })] : []),
              ].join(' · ')}
              value={[
                pieces(plan.pieces),
                ...(plan.totalGrosze
                  ? [formatPrice(plan.totalGrosze, salon.currency, locale)]
                  : []),
              ].join(' · ')}
            />
          </StockGroup>
          <Text style={styles.muted}>{w.note}</Text>
          <View style={styles.buttons}>
            <Button
              kind="secondary"
              label={w.save}
              disabled={busy || plan.wrong}
              onPress={() => void run(save, w.saved)}
            />
            <Button
              label={w.share}
              disabled={busy || plan.wrong || !plan.pieces}
              onPress={() => share([plan])}
            />
          </View>
          <Button
            kind="secondary"
            label={w.send}
            disabled={busy || plan.wrong || !plan.pieces}
            onPress={() => void run(markSent)}
          />
        </>
      ) : null}
      {draft ? closing(draft.id, w.remove, `${w.remove}?`) : null}
      {said ? (
        said.error ? (
          <ErrorText>{said.text}</ErrorText>
        ) : (
          <Text style={styles.text} role="status">
            {said.text}
          </Text>
        )
      ) : null}
      {sent.map((order) => {
        const ordered = order.items.reduce((sum, x) => sum + x.quantity, 0);
        const came = order.items.reduce((sum, x) => sum + Math.min(x.received, x.quantity), 0);
        return (
          <View key={order.id} style={{ gap: 8 }} testID="order-sent">
            <StockGroup>
              <StockRow
                label={fill(w.orderOf, { date: sentOn(order, locale) })}
                sub={fill(w.came, { n: String(came), all: String(ordered) })}
                value={fill(w.way, { n: String(ordered - came) })}
              />
              {order.items.map((x, i) => (
                <StockRow
                  key={i}
                  last={i === order.items.length - 1}
                  label={x.name}
                  value={x.received ? `${x.received} / ${x.quantity}` : pieces(x.quantity)}
                />
              ))}
            </StockGroup>
            <Button label={w.receive} disabled={busy} onPress={() => onReceive(order)} />
            {closing(order.id, w.rest, w.restAsk)}
          </View>
        );
      })}
      {/* Task 474: the orders for all suppliers in one text, with the same numbers. */}
      {suppliers.some((x) => x.plan.pieces > 0) ? (
        <View style={{ gap: 4 }} testID="products-order">
          <Button
            kind="secondary"
            label={p.orderSend}
            disabled={suppliers.some((x) => x.plan.wrong)}
            onPress={() => share(suppliers.map((x) => x.plan))}
          />
          <Text style={styles.muted}>{p.orderHint}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 44,
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  chosen: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontSize: 15, fontWeight: '600', color: colors.ink },
  panel: { gap: 10, paddingBottom: 12 },
  line: { borderBottomWidth: 1, borderColor: colors.line },
  why: { gap: 2, padding: 12, borderRadius: 12, backgroundColor: colors.soft },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
  text: { fontSize: 15, color: colors.ink },
  muted: { fontSize: 14, color: colors.muted },
  input: {
    minHeight: 44,
    minWidth: 0,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 16,
    color: colors.ink,
  },
}));
