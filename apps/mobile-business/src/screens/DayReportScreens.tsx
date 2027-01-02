import { clockText } from '../american';
import type { ReactNode } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import type { Locale } from '../api';
import { minus, result } from '../dayNet';
import {
  knownCount,
  reportCounts,
  type DayReport,
  type ReportPart,
  type ReportPerson,
  type ReportRow,
  type ReportSale,
} from '../dayReport';
import { fill, type Dictionary } from '../i18n';
import { colors, Pressable } from '../ui';
import { Amount, DayNetSummary, MoneyRow, Payments, Rows } from './DayNetSummary';
import { byMethod, dayNetWords, methodName } from './dayNetWords';
import { counted, countWord, dayReportWords, payParts, withPercent } from './dayReportWords';
import { DayNotes } from './PaymentNote';
import { rateStepWords } from './rateStepWords';
import { salesTaxWords } from './salesTaxWords';
import { themedStyles } from '../theme';

export type Shared = { locale: Locale; money: (amount: number) => string; t: Dictionary };

/** What stays with the salon; without VAT and purchase costs known it has its earlier name. */
const kept = (part: ReportPart, commission: number) =>
  part.netGrosze ?? part.revenueGrosze - commission;

/** "не указана", or the known cost and for how many pieces it is missing. */
function costText(part: ReportPart, { locale, money }: Shared) {
  const w = dayNetWords[locale];
  const cost = part.purchaseCostGrosze;
  const missing = part.productsWithoutCost ?? 0;
  if (cost == null) return null;
  return {
    known: cost !== 0 || !missing ? cost : null,
    text: (amount: (value: number) => string = money) =>
      cost === 0 && missing ? w.noCost : amount(cost),
    hint: missing ? fill(w.withoutCost, { n: String(missing) }) : undefined,
  };
}

/** The whole salon: the card on top leads to the specialists, the rest is taken from it. */
export function SalonDay({
  report,
  onTeam,
  onVat,
  ...shared
}: Shared & { report: DayReport; onTeam: () => void; onVat?: () => void }) {
  const { locale, money } = shared;
  const w = dayReportWords[locale];
  const names = dayNetWords[locale];
  const { net } = report;
  const revenue = money(report.revenueGrosze);
  const netLabel = net ? names.net : w.keeps;
  const netAmount = result(net?.netGrosze ?? report.revenueGrosze - report.commissionGrosze, money);
  const tile = (n: number, of: 'clientForms' | 'serviceForms') => (
    <View style={s.tile}>
      <Text style={s.count}>{n}</Text>
      <Text style={s.hint}>{countWord(n, of, locale)}</Text>
    </View>
  );
  return (
    <>
      <Pressable
        testID="day-top"
        accessibilityRole="button"
        accessibilityLabel={[
          w.team,
          names.revenue,
          revenue,
          netLabel,
          netAmount,
          reportCounts(report, locale),
        ]
          .filter(Boolean)
          .join(' · ')}
        onPress={onTeam}
        style={s.card}
      >
        <View style={s.between}>
          <Text style={s.hint}>{names.revenue}</Text>
          <Chevron />
        </View>
        <Amount style={s.hero}>{revenue}</Amount>
        <View style={[s.between, s.line, s.net]}>
          <Text style={s.netLabel}>{netLabel}</Text>
          <Amount style={s.netAmount}>{netAmount}</Amount>
        </View>
        <View style={s.tiles}>
          {knownCount(report.clients) && tile(report.clients, 'clientForms')}
          {knownCount(report.services) && tile(report.services, 'serviceForms')}
        </View>
      </Pressable>
      {net ? (
        <DayNetSummary {...shared} net={net} onVat={onVat} />
      ) : (
        <Rows>
          <Payments {...shared} first payments={report.payments} />
          <MoneyRow
            first={!report.payments.length}
            label={w.services}
            value={money(report.servicesGrosze)}
          />
          <MoneyRow label={w.products} value={money(report.productsGrosze)} />
          <MoneyRow label={names.specialists} value={minus(report.commissionGrosze, money)} />
        </Rows>
      )}
      {!net && !!report.salesTaxGrosze && (
        <Text style={s.hint}>
          {fill(salesTaxWords[locale].outside, { amount: money(report.salesTaxGrosze) })}
        </Text>
      )}
    </>
  );
}

/** A card for each specialist and, below them, one for the products sold without any. */
export function TeamDay({
  report,
  onPerson,
  onSale,
  ...shared
}: Shared & { report: DayReport; onPerson: (id: string) => void; onSale: () => void }) {
  const { locale, money, t } = shared;
  const w = dayReportWords[locale];
  const names = dayNetWords[locale];
  const { sale } = report;
  const cost = sale && costText(sale, shared);
  return (
    <>
      {!report.staff.length && !sale && <Text style={s.hint}>{t.accounting.empty}</Text>}
      {report.staff.map((person) => (
        <PartCard
          key={person.id}
          testID={'day-staff-' + person.id}
          icon={<Text style={s.initial}>{person.name.trim().charAt(0).toUpperCase()}</Text>}
          name={person.name}
          hint={reportCounts(person, locale)}
          status={
            person.settled != null && (
              <Text style={person.settled ? s.settled : s.unsettled}>
                {person.settled ? t.accounting.done : t.accounting.pending}
              </Text>
            )
          }
          amounts={[
            [names.revenue, money(person.revenueGrosze)],
            [names.specialist, money(person.commissionGrosze)],
            [w.toSalon, result(kept(person, person.commissionGrosze), money)],
          ]}
          onPress={() => onPerson(person.id)}
        />
      ))}
      {sale && (
        <>
          <Text accessibilityRole="header" style={s.section}>
            {w.nobody}
          </Text>
          <PartCard
            testID="day-sale-card"
            icon={<BagIcon />}
            name={w.sale}
            hint={
              knownCount(sale.quantity)
                ? fill(w.inSalon, { n: counted(sale.quantity, 'productForms', locale) })
                : undefined
            }
            amounts={[
              [names.revenue, money(sale.revenueGrosze)],
              ...(cost ? [[names.cost, cost.text()] as const] : []),
              [w.toSalon, result(kept(sale, 0), money)],
            ]}
            // "Not given" already stands in place of the amount when no cost is known.
            note={cost && cost.known !== null ? cost.hint : undefined}
            onPress={onSale}
          />
        </>
      )}
    </>
  );
}

function PartCard(props: {
  testID: string;
  icon: ReactNode;
  name: string;
  hint?: string;
  status?: ReactNode;
  amounts: (readonly [string, string])[];
  note?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      onPress={props.onPress}
      style={s.card}
    >
      <View style={s.head}>
        <View aria-hidden style={s.circle}>
          {props.icon}
        </View>
        <View style={s.who}>
          <Text style={s.name}>{props.name}</Text>
          {!!props.hint && <Text style={s.hint}>{props.hint}</Text>}
        </View>
        <View style={s.end}>
          {props.status}
          <Chevron />
        </View>
      </View>
      <View style={[s.amounts, s.line]}>
        {props.amounts.map(([label, amount]) => (
          <View key={label} style={s.amount}>
            <Text style={s.hint}>{label}</Text>
            <Amount style={s.name}>{amount}</Amount>
          </View>
        ))}
      </View>
      {!!props.note && <Text style={s.hint}>{props.note}</Text>}
    </Pressable>
  );
}

/** Revenue, how it was paid and what is taken from it: a specialist's day or the sales alone. */
function PartRows({
  part,
  commission,
  pay,
  keeps,
  ...shared
}: Shared & { part: ReportPart; commission: number; pay?: ReactNode; keeps: boolean }) {
  const { locale, money } = shared;
  const w = dayNetWords[locale];
  const cost = costText(part, shared);
  return (
    <Rows>
      <MoneyRow first bold label={w.revenue} value={money(part.revenueGrosze)} />
      <Payments {...shared} payments={part.payments ?? []} />
      {part.vatGrosze != null && <MoneyRow label="VAT" value={minus(part.vatGrosze, money)} />}
      {pay}
      {cost && (cost.known !== 0 || cost.hint) && (
        <MoneyRow
          label={pay ? w.productCost : w.cost}
          hint={cost.known !== null ? cost.hint : undefined}
          value={cost.text((amount) => minus(amount, money))}
        />
      )}
      {keeps && (
        <MoneyRow
          bold
          label={part.netGrosze == null ? dayReportWords[locale].keeps : w.net}
          value={result(kept(part, commission), money)}
        />
      )}
    </Rows>
  );
}

/** One specialist's day, the same for the owner and for the specialist, who sees no salon money. */
export function PersonDay({
  person,
  own,
  onVisit,
  ...shared
}: Shared & { person: ReportPerson; own: boolean; onVisit: (id: string) => void }) {
  const { locale, money, t } = shared;
  const w = dayReportWords[locale];
  const { percent, parts } = payParts(person, rateStepWords[locale].topUp, locale);
  // Nothing is left for the salon on the specialist's own page, so nothing is subtracted there.
  const amount = own ? money : (value: number) => minus(value, money);
  const pay = (
    <>
      <MoneyRow
        label={withPercent(dayNetWords[locale].specialist, percent)}
        value={amount(person.commissionGrosze)}
      />
      {parts.length > 0 && (
        <View style={s.parts}>
          {parts.map((part) => (
            <View key={part.label} style={s.part}>
              <Text style={s.hint}>{withPercent(part.label, part.percent)}</Text>
              <Amount style={[s.hint, s.right]}>{money(part.amount)}</Amount>
            </View>
          ))}
        </View>
      )}
    </>
  );
  const rows = person.rows;
  const notes = rows?.flatMap((row) =>
    row.note && row.visitId && Number.isFinite(row.amountGrosze)
      ? [
          {
            visitId: row.visitId,
            staffId: person.id,
            time: row.time,
            customer: row.customer ?? '',
            amountGrosze: row.amountGrosze,
            note: row.note,
          },
        ]
      : [],
  );
  return (
    <>
      <PartRows
        {...shared}
        part={person}
        commission={person.commissionGrosze}
        pay={pay}
        keeps={!own}
      />
      {person.tipsGrosze > 0 && (
        <Rows>
          <MoneyRow first label={w.tips} value={money(person.tipsGrosze)} />
          {person.payoutGrosze !== person.commissionGrosze && (
            <MoneyRow label={t.day.summaryPayout} value={money(person.payoutGrosze)} />
          )}
        </Rows>
      )}
      <DayNotes notes={notes} t={t} money={money} />
      {!!rows?.length && (
        <>
          <Text accessibilityRole="header" style={s.section}>
            {w.clients}
          </Text>
          <Rows>
            {rows.map((row, index) => (
              <ListRow
                key={row.id}
                {...shared}
                row={row}
                first={index === 0}
                title={rowBuyer(row, shared)}
                hint={rowItems(row)}
                onVisit={onVisit}
              />
            ))}
          </Rows>
        </>
      )}
    </>
  );
}

/** Products sold without a specialist: at a visit, over the counter or in an order. */
export function SaleDay({
  sale,
  onVisit,
  ...shared
}: Shared & { sale: ReportSale; onVisit: (id: string) => void }) {
  const w = dayReportWords[shared.locale];
  return (
    <>
      <PartRows {...shared} part={sale} commission={0} keeps />
      {!!sale.rows?.length && (
        <>
          <Text accessibilityRole="header" style={s.section}>
            {w.sold}
          </Text>
          <Rows>
            {sale.rows.map((row, index) => (
              <ListRow
                key={row.id}
                {...shared}
                row={row}
                first={index === 0}
                title={rowItems(row)}
                hint={rowBuyer(row, shared)}
                onVisit={onVisit}
              />
            ))}
          </Rows>
        </>
      )}
      <View style={s.note}>
        <Text style={s.hint}>{w.saleNote}</Text>
      </View>
    </>
  );
}

const rowItems = (row: ReportRow) =>
  (Array.isArray(row.items) ? row.items : [])
    .filter((item) => typeof item?.name === 'string' && item.name.trim())
    .map((item) => item.name + (item.quantity > 1 ? ' ×\u00a0' + item.quantity : ''))
    .join(', ');
function rowBuyer(row: ReportRow, { locale, t }: Shared) {
  const w = dayReportWords[locale];
  if (row.source === 'pickup' || row.source === 'courier') return w[row.source];
  return row.customer || (row.source === 'counter' ? w.street : t.day.walkIn);
}

function ListRow({
  row,
  first,
  title,
  hint,
  onVisit,
  locale,
  money,
  t,
}: Shared & {
  row: ReportRow;
  first: boolean;
  title: string;
  hint: string;
  onVisit: (id: string) => void;
}) {
  // With large text the name and the amount no longer fit beside each other.
  const { width, fontScale } = useWindowDimensions();
  const narrow = width / fontScale < 280;
  const { visitId } = row;
  const payment =
    row.paid === false
      ? dayReportWords[locale].unpaid
      : row.paid && Array.isArray(row.methods)
        ? [...row.methods]
            .sort(byMethod)
            .map((method) => methodName(method, locale, t))
            .filter(Boolean)
            .join(', ')
        : '';
  const content = (
    <>
      <Text style={s.time}>{row.time && clockText(row.time)}</Text>
      <View style={[s.about, narrow && s.whole]}>
        <Text style={s.name}>{title}</Text>
        <Text style={s.hint}>{hint}</Text>
      </View>
      <View style={s.sum}>
        {Number.isFinite(row.amountGrosze) && (
          <Amount style={s.name}>{money(row.amountGrosze)}</Amount>
        )}
        {!!payment && (
          <Text style={[s.hint, s.textRight, row.paid === false && s.unsettled]}>{payment}</Text>
        )}
      </View>
    </>
  );
  const style = [s.listRow, !first && s.line];
  return visitId ? (
    <Pressable accessibilityRole="button" onPress={() => onVisit(visitId)} style={style}>
      {content}
    </Pressable>
  ) : (
    <View style={style}>{content}</View>
  );
}

const Chevron = () => (
  <Text aria-hidden style={s.chevron}>
    ›
  </Text>
);
function BagIcon() {
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={s.handle} />
      <View style={s.bag} />
    </View>
  );
}

const s = themedStyles(() => ({
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 14,
    gap: 6,
  },
  between: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: 8,
  },
  line: { borderTopWidth: 1, borderColor: colors.line },
  hint: { color: colors.muted, fontSize: 14, flexShrink: 1 },
  hero: { fontSize: 38, fontWeight: '800', color: colors.ink },
  net: { paddingTop: 12, marginTop: 6, marginBottom: 6 },
  netLabel: { fontSize: 17, color: colors.ink, flexShrink: 1 },
  netAmount: { fontSize: 20, fontWeight: '700', color: colors.ink, marginLeft: 'auto' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    flexGrow: 1,
    flexBasis: 100,
    backgroundColor: colors.background,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  count: { fontSize: 20, fontWeight: '700', color: colors.ink },
  chevron: { fontSize: 20, color: colors.muted },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  circle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { fontSize: 16, fontWeight: '700', color: colors.ink },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  name: { fontSize: 16, fontWeight: '700', color: colors.ink },
  end: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto', flexShrink: 1 },
  settled: { fontSize: 14, color: colors.muted, flexShrink: 1 },
  unsettled: { fontSize: 14, fontWeight: '600', color: colors.danger, flexShrink: 1 },
  amounts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 10, marginTop: 4 },
  amount: { flexGrow: 1, flexBasis: 84 },
  section: { fontSize: 18, fontWeight: '700', color: colors.ink, marginTop: 4 },
  parts: { paddingBottom: 8 },
  part: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 8,
    paddingVertical: 3,
  },
  right: { marginLeft: 'auto' },
  listRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, paddingVertical: 10 },
  time: {
    minWidth: 42,
    fontSize: 15,
    lineHeight: 21,
    fontVariant: ['tabular-nums'],
    color: colors.muted,
  },
  about: { flexGrow: 1, flexShrink: 1, flexBasis: 110 },
  whole: { flexBasis: '100%' },
  sum: { marginLeft: 'auto', alignItems: 'flex-end', maxWidth: '60%' },
  textRight: { textAlign: 'right' },
  note: { padding: 14, borderRadius: 12, backgroundColor: colors.soft },
  handle: {
    width: 9,
    height: 6,
    borderWidth: 2,
    borderBottomWidth: 0,
    borderColor: colors.ink,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
  },
  bag: { width: 18, height: 14, borderWidth: 2, borderColor: colors.ink, borderRadius: 3 },
}));
