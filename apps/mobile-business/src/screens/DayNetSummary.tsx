import { clockText } from '../american';
import { useRef, useState, type ReactNode } from 'react';
import {
  Modal,
  ScrollView,
  Text,
  View,
  type ScrollViewInstance,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { DayNet, Locale } from '../api';
import { percentText } from '../commissions';
import { wrapAmount } from '../day';
import { minus, result } from '../dayNet';
import { fill, type Dictionary } from '../i18n';
import { Card, colors, Pressable } from '../ui';
import { calendarHeaderWords } from './calendarHeaderWords';
import { dayReportWords } from './dayReportWords';
import { byMethod, dayNetWords, methodName } from './dayNetWords';
import { rateStepWords } from './rateStepWords';
import { salesTaxWords } from './salesTaxWords';
import { themedStyles } from '../theme';

type Kind = 'services' | 'products';
type Shared = { net: DayNet; locale: Locale; money: (amount: number) => string; t: Dictionary };

const amountText = (amount: number, money: Shared['money']) =>
  Number.isFinite(amount) ? money(amount) : '—';

/** The rows bring their own spacing. */
export function Rows({ children }: { children: ReactNode }) {
  return (
    <Card>
      <View style={s.rows}>{children}</View>
    </Card>
  );
}

/** An amount that breaks only between its parts; a screen reader gets it whole. */
export function Amount({ style, children }: { style: StyleProp<TextStyle>; children: string }) {
  return (
    <Text accessibilityLabel={children} style={[{ color: colors.text }, style]}>
      {wrapAmount(children)}
    </Text>
  );
}

export function MoneyRow(props: {
  label: string;
  value: string;
  hint?: string;
  first?: boolean;
  bold?: boolean;
  onPress?: () => void;
}) {
  const { label, value, hint, bold, onPress } = props;
  const style = [s.row, !props.first && s.line];
  const content = (
    <>
      <View style={s.column}>
        <Text style={bold ? s.bold : s.label}>{label}</Text>
        {hint ? <Text style={s.hint}>{hint}</Text> : null}
      </View>
      <Amount style={s.value}>{value}</Amount>
    </>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" onPress={onPress} style={style}>
      {content}
    </Pressable>
  ) : (
    <View style={style}>{content}</View>
  );
}

/** The ways it was paid, in small print. */
export function Payments({
  payments,
  first,
  locale,
  money,
  t,
}: Omit<Shared, 'net'> & { payments: DayNet['payments']; first?: boolean }) {
  const rows = Array.isArray(payments) ? payments.filter(Boolean) : [];
  if (!rows.length) return null;
  return (
    <View style={[s.payments, !first && s.line]}>
      {rows
        .sort((a, b) => byMethod(a.method, b.method))
        .map((p) => (
          <View key={p.method} style={s.payment}>
            <Text style={s.hint}>{methodName(p.method, locale, t)}</Text>
            <Amount style={[s.hint, s.right]}>{amountText(p.amountGrosze, money)}</Amount>
          </View>
        ))}
    </View>
  );
}

/** How the owner's revenue, shown above it, turns into the net: the parts taken from it. */
export function DayNetSummary(props: Shared & { onVat?: () => void }) {
  const { net, locale, money, t, onVat } = props;
  const [open, setOpen] = useState<Kind | null>(null);
  const w = dayNetWords[locale];
  const names = dayReportWords[locale];
  const first = !net.payments?.length;
  // A salon in the USA has sales tax on top of its prices and no VAT inside them.
  const american = net.salesTaxGrosze !== undefined;
  const outside = [
    [w.tips, net.tipsGrosze],
    [w.vouchers, net.vouchersSoldGrosze],
    [w.delivery, net.deliveryFeesGrosze],
    [salesTaxWords[locale].outside, net.salesTaxGrosze ?? 0],
  ] as const;
  return (
    <>
      <Rows>
        <Payments first payments={net.payments} locale={locale} money={money} t={t} />
        {american ? null : !net.vatConfigured ? (
          <MoneyRow
            first={first}
            label="VAT"
            hint={w.vatMissing}
            value={w.setUp + ' ›'}
            onPress={onVat}
          />
        ) : net.vatGrosze !== null ? (
          <MoneyRow first={first} label="VAT" value={minus(net.vatGrosze, money)} onPress={onVat} />
        ) : null}
        <MoneyRow
          first={first && (american || (net.vatConfigured && net.vatGrosze === null))}
          label={w.specialists}
          value={minus(net.commissionGrosze, money)}
        />
        {!!net.monthTopUpGrosze && (
          <MoneyRow
            label={rateStepWords[locale].topUp}
            value={minus(net.monthTopUpGrosze, money)}
          />
        )}
        <MoneyRow
          label={w.productCost}
          hint={
            net.productsWithoutCost > 0
              ? fill(w.withoutCost, { n: String(net.productsWithoutCost) })
              : undefined
          }
          value={minus(net.purchaseCostGrosze, money)}
        />
      </Rows>
      <Rows>
        {(['services', 'products'] as const).map((kind, index) => (
          <MoneyRow
            key={kind}
            first={index === 0}
            label={names[kind]}
            hint={w.netHint}
            value={net[kind] ? result(net[kind].netGrosze, money) + '\u00a0›' : '—'}
            onPress={net[kind] ? () => setOpen(kind) : undefined}
          />
        ))}
      </Rows>
      {outside.map(
        ([text, amount]) =>
          amount > 0 && (
            <Text key={text} style={[s.hint, s.note]}>
              {fill(text, { amount: money(amount) })}
            </Text>
          ),
      )}
      {open && <DayNetDetails {...props} kind={open} close={() => setOpen(null)} />}
    </>
  );
}

/** One native window for both steps: the two categories, then the single sales of one of them. */
function DayNetDetails(props: Shared & { kind: Kind; close: () => void }) {
  const { net, locale, money, t, kind, close } = props;
  const [sales, setSales] = useState<Kind | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const w = dayNetWords[locale];
  const names = dayReportWords[locale];
  const back = sales ? names[sales] : calendarHeaderWords[locale].title;
  const goBack = () => (sales ? setSales(null) : close());

  const category = (key: Kind) => {
    const c = net[key];
    if (!c) return null;
    // Only the services show the price without VAT, unless the percent is counted from it.
    const withoutVat = key === 'services' || c.commissionBase === 'net';
    return (
      <View
        key={key}
        testID={'net-' + key}
        onLayout={(e) => {
          if (key === kind && key === 'products')
            scroll.current?.scrollTo({ y: e.nativeEvent.layout.y, animated: false });
        }}
      >
        <Rows>
          {Array.isArray(c.lines) && c.lines.some(Boolean) ? (
            <Pressable accessibilityRole="button" onPress={() => setSales(key)} style={s.row}>
              <Text style={[s.section, s.column]}>{names[key]}</Text>
              <Text aria-hidden style={s.section}>
                ›
              </Text>
            </Pressable>
          ) : (
            <Text accessibilityRole="header" style={[s.section, s.top]}>
              {names[key]}
            </Text>
          )}
          <MoneyRow label={w.rungUp} value={amountText(c.grossGrosze, money)} />
          {c.vatGrosze !== null && (
            <MoneyRow
              label={c.vatPercent == null ? 'VAT' : 'VAT ' + percentText(c.vatPercent, locale)}
              value={minus(c.vatGrosze, money)}
            />
          )}
          {withoutVat && c.withoutVatGrosze != null && (
            <MoneyRow label={w.withoutVat} value={amountText(c.withoutVatGrosze, money)} />
          )}
          <MoneyRow
            label={w.specialists}
            hint={
              c.commissionPercent == null
                ? undefined
                : c.vatGrosze === null
                  ? percentText(c.commissionPercent, locale)
                  : fill(c.commissionBase === 'net' ? w.ofNet : w.ofGross, {
                      percent: percentText(c.commissionPercent, locale),
                    })
            }
            value={minus(c.commissionGrosze, money)}
          />
          {!!c.monthTopUpGrosze && (
            <MoneyRow
              label={rateStepWords[locale].topUp}
              value={minus(c.monthTopUpGrosze, money)}
            />
          )}
          {key === 'products' && (
            <MoneyRow
              label={w.cost}
              hint={
                net.productsWithoutCost > 0
                  ? fill(w.withoutCost, { n: String(net.productsWithoutCost) })
                  : undefined
              }
              value={minus(c.purchaseCostGrosze, money)}
            />
          )}
          <MoneyRow bold label={w.netShort} value={result(c.netGrosze, money)} />
        </Rows>
      </View>
    );
  };

  const sale = (key: Kind, line: DayNet['services']['lines'][number]) => {
    const c = net[key];
    const withoutVat = key === 'products' || c.commissionBase === 'net';
    const about = [
      line.time && clockText(line.time),
      line.staffName &&
        (key === 'products' ? fill(w.seller, { name: line.staffName }) : line.staffName),
      (Array.isArray(line.methods) ? line.methods : [])
        .map((m) => methodName(m, locale, t))
        .map((name) => (name === 'BLIK' ? name : name.toLowerCase()))
        .join(', '),
    ];
    return (
      <Rows key={line.id}>
        <View style={s.top}>
          <Text accessibilityRole="header" style={s.bold}>
            {line.name}
            {line.quantity > 1 ? ' × ' + line.quantity : ''}
          </Text>
          <Text style={s.hint}>{about.filter(Boolean).join(' · ')}</Text>
        </View>
        <MoneyRow label={w.rungUp} value={amountText(line.grossGrosze, money)} />
        {line.vatGrosze !== null && (
          <MoneyRow
            label={c.vatPercent == null ? 'VAT' : 'VAT ' + percentText(c.vatPercent, locale)}
            value={minus(line.vatGrosze, money)}
          />
        )}
        {withoutVat && line.withoutVatGrosze != null && (
          <MoneyRow label={w.withoutVat} value={amountText(line.withoutVatGrosze, money)} />
        )}
        {line.staffName != null && (
          <MoneyRow
            label={
              w.specialist +
              (line.commissionPercent == null
                ? ''
                : ' ' + percentText(line.commissionPercent, locale))
            }
            value={minus(line.commissionGrosze, money)}
          />
        )}
        {key === 'products' && (
          <MoneyRow
            label={w.cost}
            value={
              line.purchaseCostGrosze == null ? w.noCost : minus(line.purchaseCostGrosze, money)
            }
          />
        )}
        <MoneyRow bold label={w.netShort} value={result(line.netGrosze, money)} />
      </Rows>
    );
  };

  return (
    <Modal visible onRequestClose={goBack}>
      <SafeAreaView style={s.screen}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={back}
          onPress={goBack}
          style={s.back}
        >
          <Text style={s.bold}>‹ {back}</Text>
        </Pressable>
        <ScrollView
          ref={scroll}
          key={sales ?? 'categories'}
          testID="net-details"
          contentContainerStyle={s.content}
        >
          {sales
            ? net[sales]?.lines?.filter(Boolean).map((line) => sale(sales, line))
            : (['services', 'products'] as const).map(category)}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const s = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: colors.background },
  back: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, alignSelf: 'flex-start' },
  content: { padding: 12, paddingTop: 0, paddingBottom: 32, gap: 12 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    alignContent: 'center',
    minHeight: 44,
    paddingVertical: 10,
  },
  line: { borderTopWidth: 1, borderColor: colors.line },
  rows: { marginVertical: -6 },
  top: { paddingVertical: 10 },
  // As wide as its text: an amount that does not fit goes below instead of breaking words.
  column: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' },
  label: { color: colors.ink, fontSize: 16 },
  bold: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  section: { color: colors.ink, fontSize: 19, fontWeight: '700' },
  value: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
    marginLeft: 'auto',
    textAlign: 'right',
  },
  hint: { color: colors.muted, fontSize: 14 },
  payments: { paddingVertical: 8 },
  payment: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 8,
    paddingVertical: 4,
  },
  right: { marginLeft: 'auto' },
  note: { paddingHorizontal: 4 },
}));
