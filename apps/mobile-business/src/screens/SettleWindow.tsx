import { useEffect, useRef, type ComponentRef } from 'react';
import { AccessibilityInfo, Keyboard, Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Locale } from '../api';
import { amountDigits, wrapAmount } from '../day';
import { fill, type Dictionary } from '../i18n';
import { moneyLocale } from '../money';
import { monthDay, shortDate, type Settle } from '../settleWindow';
import { Button, colors, Pressable } from '../ui';
import { visitCount } from './calendarHeaderWords';
import { themedStyles } from '../theme';

function useOpenDay(open: () => void) {
  const opening = useRef(false);
  return async () => {
    if (opening.current) return;
    opening.current = true;
    try {
      await open();
    } finally {
      opening.current = false;
    }
  };
}

type Props = {
  settle: Settle;
  today: string;
  currency: string;
  t: Dictionary;
  locale: Locale;
  onSettle: () => void;
  /** Never called for a required window: it has nothing to close it with. */
  onClose: () => void;
  onChangeSalon?: () => void;
  onSignOut: () => void;
};

/**
 * "Settle your day" over the whole app. A plain layer instead of a native Modal: iOS cannot
 * present a second Modal while a sheet of the screen below is still open.
 */
export function SettleWindow(props: Props) {
  const { settle, t, locale } = props;
  const w = t.reminder;
  const { required, missing } = settle;
  const insets = useSafeAreaInsets();
  const title = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    Keyboard.dismiss();
    // Screen readers start at the window, not at the calendar behind it.
    if (!title.current) return;
    if (Platform.OS !== 'web') {
      AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
      return;
    }
    const heading = title.current as unknown as HTMLElement;
    heading.tabIndex = -1;
    // It is read out, not operated: no focus frame around it.
    heading.style.outline = 'none';
    heading.focus();
  }, []);
  const openDay = useOpenDay(props.onSettle);
  const heading =
    settle.date !== props.today
      ? fill(w.day, { date: monthDay(settle.date, locale) })
      : required
        ? w.over
        : w.title;
  const hasVisits = Number.isSafeInteger(missing) && missing > 0;
  const money =
    hasVisits &&
    Number.isSafeInteger(settle.missingGrosze) &&
    settle.missingGrosze >= 0 &&
    typeof props.currency === 'string' &&
    /^[a-zA-Z]{3}$/.test(props.currency)
      ? new Intl.NumberFormat(moneyLocale(props.currency, locale), {
          style: 'currency',
          currency: props.currency,
          ...amountDigits(settle.missingGrosze),
        }).format(settle.missingGrosze / 100)
      : null;
  return (
    <View
      style={[
        s.shade,
        // Cover the safe areas of the screen below too.
        { top: -insets.top, bottom: -insets.bottom, paddingTop: insets.top },
      ]}
      accessibilityViewIsModal
      role="dialog"
      aria-modal
      aria-label={heading}
      testID="settle-window"
    >
      <ScrollView contentContainerStyle={s.scroll}>
        <View style={s.card}>
          <View aria-hidden style={s.circle}>
            {required ? <LockIcon /> : <CardIcon />}
          </View>
          <Text ref={title} accessible role="heading" aria-level={1} style={s.title}>
            {heading}
          </Text>
          <Text style={s.hint}>{missing === 0 ? w.review : required ? w.markAll : w.mark}</Text>
          {hasVisits && (
            <View style={s.sums}>
              <View accessible style={s.row}>
                <Text style={s.label}>{t.accounting.missing}</Text>
                <Text style={s.value}>{visitCount(missing, locale)}</Text>
              </View>
              {money && (
                <View accessible style={[s.row, s.line]}>
                  <Text style={s.label}>{w.sum}</Text>
                  <Text style={s.value}>{wrapAmount(money)}</Text>
                </View>
              )}
            </View>
          )}
          <Button
            label={missing === 0 ? t.accounting.finish : required ? w.open : w.now}
            onPress={openDay}
          />
          {required ? (
            <View style={s.exits}>
              {props.onChangeSalon && (
                <Button kind="link" compact label={t.changeSalon} onPress={props.onChangeSalon} />
              )}
              <Button kind="link" compact label={t.signOut} onPress={props.onSignOut} />
            </View>
          ) : (
            <Button kind="link" label={w.later} onPress={props.onClose} />
          )}
          {!required && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.visit.close}
              onPress={props.onClose}
              style={s.close}
            >
              <Text aria-hidden style={s.x}>
                ✕
              </Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function CardIcon() {
  return (
    <View style={s.bankCard}>
      <View style={s.stripe} />
      <View style={s.digits} />
    </View>
  );
}
function LockIcon() {
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={s.shackle} />
      <View style={s.lock} />
    </View>
  );
}

/** "26.12 not settled · 13" above the calendar while the closed window waits to come back. */
export function SettleStrip({
  settle,
  t,
  onSettle,
}: {
  settle: Settle;
  t: Dictionary;
  onSettle: () => void;
}) {
  const openDay = useOpenDay(onSettle);
  const date = shortDate(settle.date);
  const text =
    fill(t.reminder.strip, { date }) +
    (Number.isSafeInteger(settle.missing) && settle.missing > 0 ? ' · ' + settle.missing : '');
  return (
    <View style={s.strip} testID="settle-strip">
      <Text role="status" style={s.stripText}>
        {text}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t.reminder.settle}
        onPress={openDay}
        style={s.stripButton}
      >
        <Text style={s.stripLabel}>{t.reminder.settle}</Text>
      </Pressable>
    </View>
  );
}

const icon = () => ({ borderColor: colors.onAccent, borderWidth: 2 }) as const;
const s = themedStyles(() => ({
  shade: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 100,
    elevation: 100,
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 16 },
  card: {
    backgroundColor: colors.card,
    borderRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 28,
    paddingBottom: 16,
    gap: 12,
  },
  circle: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.ink,
    textAlign: 'center',
  },
  hint: { fontSize: 15, lineHeight: 21, color: colors.muted, textAlign: 'center' },
  sums: { backgroundColor: colors.background, borderRadius: 16, paddingHorizontal: 14 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: 12,
    paddingVertical: 12,
  },
  line: { borderTopWidth: 1, borderColor: colors.line },
  label: { fontSize: 16, color: colors.ink, flexShrink: 1 },
  value: { fontSize: 16, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  exits: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4 },
  close: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.soft,
  },
  x: { fontSize: 18, color: colors.ink },
  bankCard: { ...icon(), width: 28, height: 21, borderRadius: 5 },
  stripe: { height: 2, marginTop: 4, backgroundColor: colors.onAccent },
  digits: { height: 2, width: 7, marginTop: 4, marginLeft: 3, backgroundColor: colors.onAccent },
  shackle: {
    ...icon(),
    width: 13,
    height: 11,
    borderBottomWidth: 0,
    borderTopLeftRadius: 7,
    borderTopRightRadius: 7,
  },
  lock: { ...icon(), width: 21, height: 15, borderRadius: 4 },
  strip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingLeft: 14,
    paddingRight: 10,
    borderRadius: 16,
    backgroundColor: colors.accent,
  },
  stripText: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 140,
    color: colors.onAccent,
    fontSize: 15,
    fontWeight: '600',
  },
  stripButton: {
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: colors.card,
  },
  stripLabel: { color: colors.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' },
}));
