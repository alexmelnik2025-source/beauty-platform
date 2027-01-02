import { KeyboardSafe } from './KeyboardSafe';
import { wrapText } from './screens/profile/text';
import { accentFill, colors, themedStyles, useBranded, useColors } from './theme';
import {
  Children,
  createContext,
  useContext,
  useLayoutEffect,
  useEffect,
  useId,
  useState,
  type ComponentRef,
  type Ref,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable as NativePressable,
  type PressableProps,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';

/** Small shared building blocks of the client app (same look as the business app). */
export { colors };

export function useProductSurface() {
  return colors.dark ? sheet.darkProductPhoto : sheet.productPhoto;
}

/** Keep the entire control tappable without extending into neighbouring controls. */
export function Pressable({
  style,
  ...props
}: PressableProps & { ref?: Ref<ComponentRef<typeof View>> }) {
  return (
    <NativePressable
      {...props}
      style={(state) => [sheet.touchTarget, typeof style === 'function' ? style(state) : style]}
    />
  );
}

export const switchTouchTarget = Platform.select({
  web: { height: 44 },
  default: { minHeight: 44, minWidth: 44 },
});

// Only the Market root receives the route's back action.
export const MarketRootContext = createContext<{
  back: () => void;
  setMounted: (mounted: boolean) => void;
} | null>(null);

function useMarketRootButton(action: () => void) {
  const market = useContext(MarketRootContext);
  const mark = market?.back === action ? market.setMounted : undefined;
  useLayoutEffect(() => {
    mark?.(true);
    return () => mark?.(false);
  }, [mark]);
}

/** Marks the Market root for the tab swipe when the screen shows no back button. */
export function MarketRootMark({ back }: { back: () => void }) {
  useMarketRootButton(back);
  return null;
}

export function Button(props: {
  ref?: Ref<ComponentRef<typeof View>>;
  label: string;
  /** What a screen reader says when the visible label is a symbol (‹ ›). */
  a11yLabel?: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'link';
  disabled?: boolean;
  busy?: boolean;
  /** For a button that shows or hides a section: a screen reader says "expanded" / "collapsed". */
  expanded?: boolean;
}) {
  const styles = useBranded(sheet);
  const palette = useColors();
  useMarketRootButton(props.onPress);
  const kind = props.kind ?? 'primary';
  return (
    <Pressable
      ref={props.ref}
      accessibilityRole="button"
      accessibilityLabel={props.a11yLabel?.trim() ? props.a11yLabel : props.label}
      accessibilityState={{
        disabled: props.disabled || props.busy,
        busy: props.busy,
        expanded: props.expanded,
      }}
      aria-busy={props.busy}
      aria-expanded={props.expanded}
      disabled={props.disabled || props.busy}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        kind === 'secondary' && styles.secondary,
        kind === 'link' && styles.link,
        (props.disabled || pressed) && { opacity: 0.6 },
      ]}
    >
      <Text
        style={[
          styles.buttonText,
          kind !== 'primary' && { color: colors.ink },
          props.busy && { opacity: 0 },
        ]}
      >
        {props.label}
      </Text>
      {props.busy && (
        <ActivityIndicator
          aria-hidden={true}
          style={StyleSheet.absoluteFill}
          color={kind === 'primary' ? palette.onAccent : colors.ink}
        />
      )}
    </Pressable>
  );
}

/** A filter button that stays pressed (language of the catalogue). */
export function Chip(props: {
  label: string;
  /** What a screen reader says when the label is a flag and a code ("🇺🇦 UA (12)"). */
  a11yLabel?: string;
  pressed: boolean;
  compact?: boolean;
  /** Normal text with narrower sides, for a row where several must fit. */
  tight?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const styles = useBranded(sheet);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.a11yLabel?.trim() ? props.a11yLabel : props.label}
      aria-pressed={props.pressed}
      aria-expanded={props.expanded}
      accessibilityState={{
        disabled: props.disabled,
        selected: props.pressed,
        expanded: props.expanded,
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[
        styles.chip,
        props.compact && styles.compactChip,
        props.tight && styles.tightChip,
        props.pressed && styles.chipOn,
        props.disabled && { opacity: 0.6 },
      ]}
    >
      <Text
        style={[
          styles.chipText,
          props.compact && styles.compactChipText,
          props.pressed && styles.onChip,
        ]}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

/** Input feedback stays with the field that the client can correct. */
export function FieldInput({ error, style, ...props }: TextInputProps & { error?: string }) {
  const errorId = useId();
  const hasError = Boolean(error?.trim());
  return (
    <KeyboardSafe style={{ gap: 4 }}>
      <TextInput
        {...props}
        aria-invalid={hasError}
        {...(hasError && { 'aria-describedby': errorId, accessibilityHint: error })}
        style={[sheet.touchTarget, style, hasError && sheet.invalid]}
      />
      {hasError ? <ErrorText nativeID={errorId}>! {error}</ErrorText> : null}
    </KeyboardSafe>
  );
}

export function Heading({
  children,
  centered,
  ref,
}: {
  children: ReactNode;
  centered?: boolean;
  /** For a heading that takes the focus when its screen opens (useFocusHeading). */
  ref?: Ref<ComponentRef<typeof Text>>;
}) {
  return (
    <Text
      ref={ref}
      {...(ref && { accessible: true, ...(Platform.OS === 'web' && { tabIndex: -1 }) })}
      role="heading"
      aria-level={1}
      style={[sheet.heading, centered && { maxWidth: '100%', textAlign: 'center' }]}
    >
      {children}
    </Text>
  );
}

export function ErrorText({ children, nativeID }: { children: ReactNode; nativeID?: string }) {
  const announcement =
    Platform.OS === 'ios'
      ? Children.toArray(children)
          .filter((child) => typeof child === 'string' || typeof child === 'number')
          .join('')
      : '';
  useEffect(() => {
    if (announcement) AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  return (
    <Text
      nativeID={nativeID}
      role="alert"
      accessibilityLiveRegion={Platform.OS === 'android' ? 'assertive' : undefined}
      style={sheet.error}
    >
      {children}
    </Text>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={sheet.card}>{children}</View>;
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
      // Let the stable parent keep the gesture if data replaces these cards mid-swipe.
      pointerEvents="none"
      accessibilityLabel={label}
      accessible
      aria-busy={true}
      accessibilityRole="progressbar"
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

const sheet = themedStyles(() => ({
  touchTarget: { minWidth: 44, minHeight: 44 },
  productPhoto: {
    backgroundColor: colors.productSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  darkProductPhoto: { backgroundColor: colors.productSurfaceDark },
  button: {
    ...accentFill(),
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    maxWidth: '100%',
  },
  secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  link: { backgroundColor: 'transparent', borderWidth: 0, paddingHorizontal: 8 },
  buttonText: {
    color: colors.onAccent,
    fontSize: 16,
    fontWeight: '600',
    maxWidth: '100%',
    textAlign: 'center',
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 14,
    maxWidth: '100%',
    justifyContent: 'center',
  },
  compactChip: { paddingHorizontal: 7, paddingVertical: 4 },
  compactChipText: { fontSize: 12 },
  tightChip: { paddingHorizontal: 9 },
  invalid: { borderColor: colors.danger, borderWidth: 1 },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accentEdge },
  onChip: { color: colors.onAccent },
  chipText: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  heading: { fontSize: 26, fontWeight: '700', color: colors.ink },
  error: { ...wrapText, color: colors.danger, fontSize: 15 },
  card: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 4,
  },
}));
