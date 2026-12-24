import { memo } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import type { Dictionary } from '../i18n';
import type { Notice, InboxDestination } from '../notifications';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';

export function NoticeCard({
  notice,
  t,
  title,
  body,
  when,
  source,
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
  source?: string;
  label: string;
  target: InboxDestination | null;
  open: (notice: Notice, destination: InboxDestination | null) => void;
  error: string | null;
  retry: (id: string) => Promise<void>;
  retryDisabled: boolean;
}) {
  const n = t.notifications;
  const content = (
    <NoticeContent
      read={notice.read}
      cancelled={notice.type === 'appointment.cancelled'}
      title={title}
      source={source}
      when={when}
      body={body}
    />
  );
  if (notice.read && !target) {
    return (
      <View accessible role="listitem" accessibilityLabel={label}>
        {content}
      </View>
    );
  }
  return (
    <View role="listitem">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={Platform.OS === 'web' && !notice.read ? `${n.unread}: ${label}` : label}
        accessibilityValue={Platform.OS !== 'web' && !notice.read ? { text: n.unread } : undefined}
        onPress={() => open(notice, target)}
        style={({ pressed }) => pressed && { opacity: 0.7 }}
      >
        {content}
      </Pressable>
      {notice.type === 'visits.unclosed' &&
        (notice.data.visits?.length ?? 0) > 1 &&
        notice.data.visits?.map((visit) => (
          <Button
            key={visit.appointmentId}
            kind="link"
            label={[visit.time, visit.customerName, visit.serviceName, visit.staffName]
              .filter(Boolean)
              .join(' · ')}
            onPress={() => open(notice, { screen: 'visit', id: visit.appointmentId })}
          />
        ))}
      {error !== null && (
        <>
          <ErrorText>{error}</ErrorText>
          <Button
            kind="secondary"
            label={t.retry}
            a11yLabel={`${t.retry}: ${label}`}
            disabled={retryDisabled}
            onPress={() => retry(notice.id)}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  kind: { maxWidth: '100%', fontSize: 15, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  bad: { color: colors.danger },
  value: { fontSize: 17, color: colors.ink },
  muted: { color: colors.muted, fontSize: 15 },
  small: { maxWidth: '100%', flexShrink: 1, color: colors.muted, fontSize: 13 },
});

const NoticeContent = memo(function NoticeContent({
  read,
  cancelled,
  title,
  source,
  when,
  body,
}: {
  read: boolean;
  cancelled: boolean;
  title: string;
  source?: string;
  when?: string;
  body: string;
}) {
  return (
    <View aria-hidden>
      <Card>
        <View style={styles.top}>
          <Text style={[styles.kind, cancelled && styles.bad]}>
            {read ? '' : '● '}
            {title}
          </Text>
          {source && <Text style={styles.small}>{source}</Text>}
        </View>
        {when && <Text style={styles.value}>{when}</Text>}
        {body && <Text style={styles.muted}>{body}</Text>}
      </Card>
    </View>
  );
});
