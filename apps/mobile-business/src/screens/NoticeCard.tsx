import { memo } from 'react';
import { Platform, Text, View } from 'react-native';
import type { Dictionary } from '../i18n';
import type { Notice, InboxDestination } from '../notifications';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { NoticeIcon } from './NoticeIcon';
import { themedStyles } from '../theme';

/** One row of a group; the rows of a group together draw one white card. */
export function NoticeCard({
  notice,
  t,
  title,
  body,
  when,
  arrived,
  first,
  last,
  label,
  target,
  open,
  error,
  retry,
  retryDisabled,
}: {
  notice: Notice;
  t: Dictionary;
  title: string;
  body: string;
  when?: string;
  arrived: string;
  first: boolean;
  last: boolean;
  label: string;
  target: InboxDestination | null;
  open: (notice: Notice, destination: InboxDestination | null) => void;
  error: string | null;
  retry: (id: string) => Promise<void>;
  retryDisabled: boolean;
}) {
  const n = t.notifications;
  // Android clears the whole content description when accessibilityValue is removed.
  const unreadInValue = Platform.OS === 'ios' && !notice.read;
  const place = [styles.card, first && styles.first, last && styles.last];
  const content = (
    <NoticeContent
      type={notice.type}
      read={notice.read}
      divided={!first}
      title={title}
      when={when}
      body={body}
      arrived={arrived}
    />
  );
  if (notice.read && !target) {
    return (
      <View accessible role="listitem" accessibilityLabel={label} style={place}>
        {content}
      </View>
    );
  }
  return (
    <View role="listitem" style={place}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={!notice.read && !unreadInValue ? `${n.unread}: ${label}` : label}
        accessibilityValue={unreadInValue ? { text: n.unread } : undefined}
        onPress={() => open(notice, target)}
        style={({ pressed }) => pressed && { opacity: 0.7 }}
      >
        {content}
      </Pressable>
      {error !== null && (
        <View style={styles.error}>
          <ErrorText>{error}</ErrorText>
          <Button
            kind="secondary"
            label={t.retry}
            a11yLabel={`${t.retry}: ${label}`}
            disabled={retryDisabled}
            onPress={() => retry(notice.id)}
          />
        </View>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingHorizontal: 14,
  },
  first: { borderTopWidth: 1, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  last: { borderBottomWidth: 1, borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 14 },
  divided: { borderTopWidth: 1, borderColor: colors.line },
  words: { flex: 1, minWidth: 0, gap: 2 },
  top: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: 8,
  },
  // A long title wraps beside the time; with large text the time goes under it instead.
  kind: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 150,
    // At double text size a word wider than the row breaks instead of running out.
    minWidth: 0,
    fontSize: 16,
    fontWeight: '700',
    color: colors.ink,
  },
  when: { fontSize: 15, fontWeight: '600', color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  arrived: { color: colors.muted, fontSize: 13 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 7 },
  unread: { backgroundColor: colors.chart },
  error: { gap: 8, paddingBottom: 14 },
}));

const NoticeContent = memo(function NoticeContent({
  type,
  read,
  divided,
  title,
  when,
  body,
  arrived,
}: {
  type: Notice['type'];
  read: boolean;
  divided: boolean;
  title: string;
  when?: string;
  body: string;
  arrived: string;
}) {
  return (
    <View aria-hidden style={[styles.row, divided && styles.divided]}>
      <NoticeIcon type={type} />
      <View style={styles.words}>
        <View style={styles.top}>
          <Text style={styles.kind}>{title}</Text>
          {!!arrived && <Text style={styles.arrived}>{arrived}</Text>}
        </View>
        {!!when && <Text style={styles.when}>{when}</Text>}
        {!!body && <Text style={styles.muted}>{body}</Text>}
      </View>
      <View testID={read ? undefined : 'unread-dot'} style={[styles.dot, !read && styles.unread]} />
    </View>
  );
});
