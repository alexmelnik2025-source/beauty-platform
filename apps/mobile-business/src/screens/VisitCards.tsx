import type { ReactNode } from 'react';
import { Image, Linking, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { AppointmentDetail } from '../api';
import type { Dictionary } from '../i18n';
import { displayPhone } from '../phone';
import { phoneIcon } from '../phoneIcon';
import { Button, Card, colors, ErrorText, Pressable } from '../ui';
import { themedStyles } from '../theme';

/** The client in one row: the name opens the client's card, a call and SMS are on the right. */
export function VisitClientCard({
  customer,
  t,
  onOpen,
}: {
  customer: AppointmentDetail['customer'];
  t: Dictionary;
  /** Absent for a colleague's visit: only the name is shown. */
  onOpen?: () => void;
}) {
  const v = t.visit;
  if (!customer)
    return (
      <Card>
        <Text style={styles.name}>{t.day.walkIn}</Text>
      </Card>
    );
  if (!onOpen)
    return (
      <Card>
        <Text style={styles.name}>{customer.name}</Text>
      </Card>
    );
  const { phone, email } = customer;
  return (
    <Card>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t.clients.card}: ${customer.name}`}
          onPress={onOpen}
          style={styles.client}
        >
          <Text style={styles.name}>
            <Text>{customer.name}</Text> ›
          </Text>
          {phone || email ? (
            <Text style={styles.muted}>{phone ? displayPhone(phone) : email}</Text>
          ) : phone === null ? (
            <Text style={styles.muted}>{v.contactsHidden}</Text>
          ) : null}
        </Pressable>
        {phone ? (
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${v.call} ${phone}`}
              onPress={() => void Linking.openURL(`tel:${phone}`)}
              style={styles.contact}
            >
              <Image
                accessible={false}
                source={phoneIcon}
                style={[{ width: 20, height: 20 }, colors.dark && { tintColor: colors.ink }]}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={v.sms}
              onPress={() => void Linking.openURL(`sms:${phone}`)}
              style={styles.contact}
            >
              <Text style={styles.sms}>{v.sms}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Card>
  );
}

/** A part of the service card below a thin line. */
export function CardLine({ children }: { children: ReactNode }) {
  return <View style={styles.line}>{children}</View>;
}

/** The question before a payment is undone. "No" is the emphasised answer. */
export function VisitCorrectionDialog({
  title,
  text,
  no,
  yes,
  busy,
  error,
  children,
  disabled,
  onNo,
  onYes,
}: {
  title: string;
  text: string;
  no: string;
  yes: string;
  busy: boolean;
  error?: string;
  children?: ReactNode;
  disabled?: boolean;
  onNo: () => void;
  onYes: () => void;
}) {
  const close = () => {
    if (!busy) onNo();
  };
  return (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessible={false}
          disabled={busy}
          onPress={close}
        />
        <View style={styles.dialog} accessibilityViewIsModal testID="visit-correction">
          <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
            <Text role="heading" style={styles.question}>
              {title}
            </Text>
            <Text style={styles.text}>{text}</Text>
            {children}
            {error ? <ErrorText>{error}</ErrorText> : null}
            <View style={styles.answers}>
              <View style={[styles.answer, styles.no]}>
                <Button kind="link" label={no} disabled={busy} onPress={onNo} />
              </View>
              <View style={styles.answer}>
                <Button
                  kind="secondary"
                  label={yes}
                  busy={busy}
                  disabled={disabled}
                  onPress={onYes}
                />
              </View>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  client: { flexGrow: 1, flexShrink: 1, flexBasis: 150, minHeight: 44, gap: 2 },
  name: { fontSize: 20, fontWeight: '700', color: colors.ink, maxWidth: '100%' },
  muted: { fontSize: 15, color: colors.muted, maxWidth: '100%' },
  contact: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
  },
  sms: { fontSize: 15, fontWeight: '600', color: colors.ink },
  line: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 8, paddingTop: 12, gap: 6 },
  overlay: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: colors.overlay },
  dialog: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '90%',
    alignSelf: 'center',
    backgroundColor: colors.card,
    borderRadius: 18,
  },
  question: { fontSize: 20, fontWeight: '700', color: colors.ink },
  text: { fontSize: 16, color: colors.ink },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  answer: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', maxWidth: '100%' },
  no: { borderWidth: 2, borderColor: colors.ink, borderRadius: 14 },
}));
