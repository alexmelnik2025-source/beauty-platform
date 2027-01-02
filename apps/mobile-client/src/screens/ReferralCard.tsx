import { memo, useLayoutEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { bookingUrl, type ClientLoyaltyCard, type Locale } from '../api';
import { WEB_URL } from '../config';
import { fill } from '../i18n';
import {
  friendCode,
  referralFriend,
  referralLink,
  referralShare,
  referralTerms,
} from '../referral';
import { referralWords } from '../referralWords';
import { QrView } from '../QrView';
import { shareSalon } from '../share';
import { Button, Card, colors } from '../ui';
import { wrapText } from './profile/text';
import { shareTools } from './shareTools';
import { themedStyles, useTheme } from '../theme';

type ReferralCardProps = {
  card: ClientLoyaltyCard;
  locale: Locale;
};

/**
 * "Poleć znajomego" inside a salon's card in "My bonuses" (owner 26.12.2026,
 * docs/mockups/2026-12-26-kod-drug.png; the link and its QR code 02.01.2027, docs/vibni/
 * bonusy-6-druzya.png): the two numbers, my link that fills the code in by itself, "Share" and
 * "Copy", and who came with the code. Nothing is drawn when the salon has it switched off.
 */
export const ReferralCard = memo(function ReferralCard({ card, locale }: ReferralCardProps) {
  useTheme();
  const name = card.organization?.name;
  if (!card.referral || typeof name !== 'string' || !name.trim()) return null;

  // Keep pending actions and their feedback tied to the original invitation.
  // The same check as in referralShare: a salon-only message is never reported as having a code.
  const code = friendCode(card.referral.code);
  const slug = typeof card.bookingSlug === 'string' ? card.bookingSlug.trim() : '';
  return (
    <ReferralContent
      key={JSON.stringify([card.organization.id, name, code, slug, card.referral.friendPercent])}
      card={card}
      locale={locale}
      code={code}
      slug={slug}
    />
  );
});

function ReferralContent({
  card,
  locale,
  code,
  slug,
}: ReferralCardProps & { code: string; slug: string }) {
  const [info, setInfo] = useState<'copied' | 'linkCopied' | 'textCopied' | 'failed' | null>(null);
  const [pending, setPending] = useState<'copy' | 'share' | null>(null);
  const busy = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const referral = card.referral;
  if (!referral) return null;
  const w = referralWords[locale];
  const salon = card.organization.name;

  const friends = Array.isArray(referral.friends)
    ? referral.friends.filter(
        (friend) => friend?.status === 'waiting' || friend?.status === 'rewarded',
      )
    : [];
  if (!code && !friends.length) return null;
  const link = slug ? referralLink(bookingUrl(WEB_URL, locale, slug), code) : '';

  async function send(action: 'copy' | 'share') {
    // Sharing can also write to the clipboard when the share sheet is unavailable.
    if (!active.current || busy.current) return;
    busy.current = true;
    setPending(action);
    setInfo(null);
    try {
      const tools = shareTools();
      if (action === 'copy') {
        if (!tools.copy) throw new Error('No clipboard');
        await tools.copy(link || code);
        if (active.current) setInfo(link ? 'linkCopied' : 'copied');
      } else {
        const content = referralShare({ ...referral!, code }, salon, link, locale);
        // A dismissed card must never overwrite the clipboard on a late share failure.
        const copy = tools.copy;
        const result = await shareSalon(
          content,
          {
            ...tools,
            copy:
              copy &&
              (async (text) => {
                if (!active.current) throw new Error('Stale invitation');
                await copy(text);
              }),
          },
          'message',
        );
        if (!active.current) return;
        setInfo(result === 'copied' ? 'textCopied' : result === 'failed' ? 'failed' : null);
      }
    } catch {
      if (active.current) setInfo('failed');
    } finally {
      busy.current = false;
      if (active.current) setPending(null);
    }
  }

  return (
    <View style={styles.cards}>
      {code ? (
        <Card>
          <View testID="referral-card" style={styles.group}>
            <Text role="heading" aria-level={3} style={styles.title}>
              {w.title}
            </Text>
            <Text style={styles.text}>{referralTerms(referral, card.currency, locale)}</Text>
            <View style={styles.codeBox}>
              {link ? (
                <View testID="referral-qr">
                  <QrView text={link} label={`QR: ${w.link}, ${salon}`} module={3} />
                </View>
              ) : null}
              <View style={[styles.codeText, !link && styles.centered]}>
                {link ? <Text style={styles.linkTitle}>{w.link}</Text> : null}
                <Text style={styles.muted}>{link ? w.linkHint : w.yourCode}</Text>
              </View>
              {/* On a line of its own: beside the QR code it broke in two with larger text. */}
              <View style={styles.codeLine}>
                <Text
                  selectable
                  accessibilityLabel={`${w.yourCode}: ${code.split('').join(' ')}`}
                  testID="referral-code"
                  style={styles.code}
                >
                  {code}
                </Text>
              </View>
            </View>
            <View style={styles.actions}>
              {slug ? (
                <View style={styles.share}>
                  <Button
                    label={w.share}
                    busy={pending === 'share'}
                    disabled={pending === 'copy'}
                    a11yLabel={`${w.share}: ${w.title}, ${salon}`}
                    onPress={() => void send('share')}
                  />
                </View>
              ) : null}
              <View style={styles.copy}>
                <Button
                  kind="secondary"
                  label={w.copy}
                  busy={pending === 'copy'}
                  disabled={pending === 'share'}
                  a11yLabel={`${w.copy}: ${link ? w.link : w.yourCode}, ${salon}`}
                  onPress={() => void send('copy')}
                />
              </View>
            </View>
            {info ? (
              <Text role="status" aria-live="polite" style={styles.muted}>
                {info === 'failed' ? fill(w.failed, { code }) : w[info]}
              </Text>
            ) : null}
          </View>
        </Card>
      ) : null}
      {friends.length > 0 && (
        <Card>
          <View testID="referral-friends">
            <Text role="heading" aria-level={3} style={[styles.title, { marginBottom: 8 }]}>
              {w.friends}
            </Text>
            <View role="list" aria-label={`${w.friends}: ${salon}`}>
              {friends.map((friend, i) => {
                const row = referralFriend(
                  {
                    ...friend,
                    firstName: typeof friend.firstName === 'string' ? friend.firstName : null,
                  },
                  card.currency,
                  locale,
                );
                return (
                  <View key={i} role="listitem" style={styles.row}>
                    <View style={styles.who}>
                      <Text style={styles.name}>{row.name}</Text>
                      <Text style={styles.muted}>{row.detail}</Text>
                    </View>
                    <Text style={[styles.chip, row.rewarded && styles.chipReady]}>{row.badge}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        </Card>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  cards: { gap: 12, marginTop: 12 },
  group: { gap: 10 },
  title: { ...wrapText, fontSize: 16, fontWeight: '700', color: colors.ink },
  text: { ...wrapText, color: colors.ink, fontSize: 15, lineHeight: 21 },
  muted: { ...wrapText, color: colors.muted, fontSize: 14, lineHeight: 20 },
  codeBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: colors.background,
  },
  codeText: { flexGrow: 1, flexShrink: 1, flexBasis: 150, gap: 2 },
  codeLine: { width: '100%', alignItems: 'center' },
  centered: { alignItems: 'center' },
  linkTitle: { ...wrapText, fontSize: 15, fontWeight: '700', color: colors.ink },
  code: {
    ...wrapText,
    maxWidth: '100%',
    fontFamily: 'monospace',
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: 3,
    color: colors.ink,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  share: { flexGrow: 1.3, flexShrink: 1, flexBasis: 130 },
  copy: { flexGrow: 1, flexShrink: 1, flexBasis: 110 },
  row: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  who: { flexBasis: 120, flexGrow: 1, flexShrink: 1 },
  name: { ...wrapText, color: colors.ink, fontSize: 15, fontWeight: '700' },
  chip: {
    ...wrapText,
    maxWidth: '100%',
    marginLeft: 'auto',
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    textAlign: 'center',
  },
  chipReady: {
    color: colors.success,
    borderColor: colors.successBorder,
    backgroundColor: colors.successSurface,
  },
}));
