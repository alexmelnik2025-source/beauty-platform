import { colors } from './colors';
export { colors };
import { TabBarLens } from './TabBarLens';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable as NativePressable,
  type PressableProps,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { BusinessNetwork } from './network';
import { themedStyles } from './theme';

export const BusinessNetworkContext = createContext<BusinessNetwork | null>(null);

/** Keep the entire control tappable without extending into neighbouring controls. */
export function Pressable({ style, ...props }: PressableProps) {
  // React Native Web reads individual ARIA attributes instead of accessibilityState.
  const state = props.accessibilityState;
  return (
    <NativePressable
      aria-busy={state?.busy}
      aria-checked={state?.checked}
      aria-expanded={state?.expanded}
      aria-selected={props.accessibilityRole === 'tab' ? state?.selected : undefined}
      aria-pressed={props.accessibilityRole === 'button' ? state?.selected : undefined}
      {...props}
      style={(state) => [styles.touchTarget, typeof style === 'function' ? style(state) : style]}
    />
  );
}

export function BusinessTabBar<T extends string>({
  tabs,
  selected,
  onSelect,
  bottomInset,
}: {
  tabs: readonly { id: T; icon: string; label: string }[];
  selected: T;
  onSelect: (id: T) => void;
  bottomInset?: number;
}) {
  return (
    <TabBarLens tabs={tabs} selected={selected} onSelect={onSelect} bottomInset={bottomInset} />
  );
}

export function NewVisitButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.newVisit}
    >
      <Text aria-hidden allowFontScaling={false} style={styles.plus}>
        +
      </Text>
    </Pressable>
  );
}

export const switchTouchTarget = Platform.select({
  web: { height: 44 },
  default: { minHeight: 44, minWidth: 44 },
});

export function Button(props: {
  label: string;
  /** What a screen reader says when the visible label is a symbol (‹ ›). */
  a11yLabel?: string;
  accessibilityRole?: 'button' | 'link';
  onPress: () => void | Promise<void>;
  kind?: 'primary' | 'secondary' | 'link';
  disabled?: boolean;
  busy?: boolean;
  compact?: boolean;
  expanded?: boolean;
  selected?: boolean;
}) {
  const kind = props.kind ?? 'primary';
  const submitting = useRef(false);

  async function handlePress() {
    if (submitting.current || props.busy || props.disabled) return;
    // The next press can arrive before the parent renders its busy state.
    submitting.current = true;
    try {
      const action = props.onPress();
      // Busy-aware callbacks that return void still need the lock until this event ends.
      if (action !== undefined || props.busy !== undefined) await action;
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Pressable
      accessibilityRole={props.accessibilityRole ?? 'button'}
      accessibilityLabel={props.a11yLabel?.trim() ? props.a11yLabel : props.label}
      accessibilityState={{
        busy: props.busy,
        disabled: props.disabled || props.busy,
        expanded: props.expanded,
        selected: props.selected,
      }}
      aria-busy={props.busy}
      aria-expanded={props.expanded}
      aria-pressed={props.selected}
      disabled={props.disabled || props.busy}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.button,
        kind === 'secondary' && styles.secondary,
        kind === 'link' && styles.link,
        props.compact && styles.compact,
        props.selected && { backgroundColor: colors.soft },
        (props.disabled || pressed) && { opacity: 0.6 },
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          props.compact && styles.compactText,
          (kind !== 'primary' || props.selected) && { color: colors.ink },
          props.busy && { opacity: 0 },
        ]}
      >
        {props.label}
      </Text>
      {props.busy && (
        <ActivityIndicator
          aria-hidden
          style={StyleSheet.absoluteFill}
          color={kind === 'primary' && !props.selected ? colors.onAccent : colors.ink}
        />
      )}
    </Pressable>
  );
}

/** `compact`: a smaller letter for a long single word that would break in half at large text. */
export function Heading({ children, compact }: { children: ReactNode; compact?: boolean }) {
  const network = useContext(BusinessNetworkContext);
  const initialTitle = useRef(children);
  useLayoutEffect(() => network?.enterScreen(initialTitle.current), [network]);
  return (
    <Text role="heading" aria-level={1} style={[styles.heading, compact && { fontSize: 18 }]}>
      {children}
    </Text>
  );
}

export function ErrorText({ children, nativeID }: { children: ReactNode; nativeID?: string }) {
  if (!children) return null;
  return (
    <Text role="alert" nativeID={nativeID} style={styles.error}>
      {children}
    </Text>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <Button
        kind="link"
        label={`${label} ${expanded ? '▾' : '▸'}`}
        a11yLabel={label}
        expanded={expanded}
        onPress={() => setExpanded((open) => !open)}
      />
      <View style={{ gap: 8, display: expanded ? 'flex' : 'none' }}>{children}</View>
    </View>
  );
}

export function LoadingCards({ label }: { label: string }) {
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      aria-busy={true}
      accessibilityState={{ busy: true }}
      style={{ gap: 8 }}
    >
      {[0, 1, 2].map((row) => (
        <Card key={row}>
          <View
            accessible={false}
            style={{ height: 14, width: '45%', borderRadius: 6, backgroundColor: colors.soft }}
          />
          <View
            accessible={false}
            style={{ height: 10, width: '70%', borderRadius: 5, backgroundColor: colors.soft }}
          />
        </Card>
      ))}
    </View>
  );
}

const styles = themedStyles(() => ({
  newVisit: {
    position: 'absolute',
    right: 14,
    bottom: 4,
    backgroundColor: colors.addVisit,
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  plus: { color: colors.onAccent, fontSize: 32, lineHeight: 38, includeFontPadding: false },
  touchTarget: { minWidth: 44, minHeight: 44 },
  button: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    maxWidth: '100%',
  },
  secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  link: { backgroundColor: 'transparent', paddingHorizontal: 8 },
  compact: { paddingHorizontal: 10, paddingVertical: 7, minHeight: 44 },
  compactText: { fontSize: 14 },
  buttonText: {
    color: colors.onAccent,
    fontSize: 16,
    fontWeight: '600',
    maxWidth: '100%',
    textAlign: 'center',
  },
  heading: { fontSize: 26, fontWeight: '700', color: colors.ink },
  error: { color: colors.danger, fontSize: 15 },
  card: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 4,
  },
}));
