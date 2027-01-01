import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import {
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { Dictionary } from '../i18n';
import { Button, colors, ErrorText, Pressable } from '../ui';

/** A card that slides up over the screen: title, ×, an optional grey line and the content. */
export function BottomSheet(props: {
  title: string;
  hint?: string;
  closeLabel: string;
  /** Without × the person has to choose one of the buttons (or tap outside). */
  plain?: boolean;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const close = () => {
    if (!props.busy) props.onClose();
  };
  return (
    <Modal
      visible
      transparent
      animationType="slide"
      accessibilityLabel={props.title}
      onRequestClose={close}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <Pressable
          accessible={false}
          aria-hidden
          tabIndex={-1}
          onPress={close}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.sheet} onAccessibilityEscape={close}>
          <View style={styles.head}>
            <Text role="heading" aria-level={2} style={styles.title}>
              {props.title}
            </Text>
            {props.plain ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={props.closeLabel}
                disabled={props.busy}
                onPress={close}
                style={styles.close}
              >
                <Text aria-hidden style={styles.cross}>
                  ×
                </Text>
              </Pressable>
            )}
          </View>
          {props.hint ? <Text style={styles.hint}>{props.hint}</Text> : null}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            {props.children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Owner 01.01.2027: after a change there is one wide black button at the bottom, nothing else. */
export function SaveBar(props: {
  label: string;
  busy?: boolean;
  error?: string;
  onSave: () => void | Promise<unknown>;
  /** A quieter action above the button. */
  children?: ReactNode;
}) {
  return (
    <View style={styles.bar}>
      {props.error ? <ErrorText>{props.error}</ErrorText> : null}
      {props.children}
      <Button
        label={props.label}
        busy={props.busy ?? false}
        onPress={async () => {
          await props.onSave();
        }}
      />
    </View>
  );
}

/** "Сохранить изменения?" — asked when the person leaves without saving. */
export function LeaveSheet(props: {
  t: Dictionary;
  /** What was changed: "Вы поменяли правила записи." */
  what: string;
  busy?: boolean;
  onSave: () => void | Promise<unknown>;
  onDiscard: () => void;
  onClose: () => void;
}) {
  const w = props.t.settings;
  return (
    <BottomSheet
      title={w.saveAsk}
      hint={props.what}
      closeLabel={w.close}
      plain
      busy={props.busy}
      onClose={props.onClose}
    >
      <Button
        label={w.save}
        busy={props.busy ?? false}
        onPress={async () => {
          await props.onSave();
        }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={w.dontSave}
        disabled={props.busy}
        onPress={props.onDiscard}
        style={styles.quiet}
      >
        <Text style={styles.quietText}>{w.dontSave}</Text>
      </Pressable>
    </BottomSheet>
  );
}

/**
 * Leaving a screen with a save bar. `leave(go)` goes at once when nothing changed and asks
 * otherwise; "Сохранить" goes on only when `save` says it worked.
 */
export function useLeaveCheck(options: {
  t: Dictionary;
  dirty: boolean;
  what: string;
  busy: boolean;
  save: () => Promise<boolean | void>;
  discard: () => void;
}) {
  const [next, setNext] = useState<{ go: () => void } | null>(null);
  return {
    leave(go: () => void) {
      if (options.busy) return;
      if (options.dirty) setNext({ go });
      else go();
    },
    sheet: next ? (
      <LeaveSheet
        t={options.t}
        what={options.what}
        busy={options.busy}
        onClose={() => setNext(null)}
        onDiscard={() => {
          setNext(null);
          options.discard();
          next.go();
        }}
        onSave={async () => {
          const saved = await options.save();
          setNext(null);
          if (saved) next.go();
        }}
      />
    ) : null,
  };
}

/** Android "back" does the same as the link at the top. */
export function useBackButton(back: () => void, active = true) {
  const press = useEffectEvent(back);
  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      press();
      return true;
    });
    return () => sub.remove();
  }, [active]);
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '90%',
    backgroundColor: colors.card,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingTop: 20,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 32,
    paddingHorizontal: 20,
  },
  title: { flex: 1, fontSize: 20, fontWeight: '700', color: colors.ink },
  close: {
    width: 44,
    height: 44,
    marginVertical: -6,
    marginRight: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cross: { fontSize: 26, lineHeight: 30, color: colors.muted },
  hint: { paddingHorizontal: 20, paddingTop: 4, fontSize: 15, color: colors.muted },
  content: { padding: 20, paddingTop: 16, gap: 12 },
  bar: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 14, gap: 8 },
  quiet: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  quietText: { fontSize: 16, fontWeight: '600', color: colors.muted, textAlign: 'center' },
});
