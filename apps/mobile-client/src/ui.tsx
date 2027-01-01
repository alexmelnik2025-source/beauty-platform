import { KeyboardSafe } from './KeyboardSafe';
import { wrapText } from './screens/profile/text';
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
  useColorScheme,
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

/** Small shared building blocks and colours of the client app (same look as the business app). */
export const colors = {
  /**
   * Task 190: strict black and white (GESTALT): light grey page, white cards, black text and
   * buttons, thin grey lines; no beige or brown. `accent` is the salon's accent colour (black
   * for now); `placeholder` and `soft` are the greys of hints and quiet backgrounds.
   */
  background: '#f4f4f2',
  card: '#ffffff',
  ink: '#111111',
  muted: '#666666',
  line: '#e2e2e2',
  /** The frame of an input: at least 3:1 on white and on the page (owner 02.01.2027). */
  field: '#8a8a8a',
  accent: '#111111',
  placeholder: '#9a9a9a',
  soft: '#ececec',
  danger: '#b3261e',
  success: '#1e6b3a',
  successBorder: '#b9dcc4',
  successSurface: '#eef7f0',
  dangerBorder: '#efc6c2',
  open: '#1f7a45',
  mapPin: '#c72d43',
  tabSurface: 'rgba(255,255,255,1)',
  tabActive: '#2F55D4',
  tabInactive: '#6b6b6b',
  shadow: '#000000',
  silverBorder: '#bcbcbc',
  silverText: '#222222',
  silverEdge: '#d6d6d6',
  silverHighlight: '#f8f8f8',
  categorySurface: '#e9e9e6',
  salonPlaceholder: '#e4e3df',
  salonPlaceholderText: '#54534e',
  catalogHeader: '#465866',
  inStock: '#21633e',
  productSurface: '#fff',
  productSurfaceDark: '#f2f2f1',
  dealSurface: '#e4f3cd',
  tabHighlight: 'rgba(255,255,255,0.85)',
  mapOverlay: 'rgba(255,255,255,0.9)',
  favoriteSurface: 'rgba(255,255,255,0.75)',
};

export function useProductSurface() {
  return useColorScheme() === 'dark' ? styles.darkProductPhoto : styles.productPhoto;
}

/** Keep the entire control tappable without extending into neighbouring controls. */
export function Pressable({
  style,
  ...props
}: PressableProps & { ref?: Ref<ComponentRef<typeof View>> }) {
  return (
    <NativePressable
      {...props}
      style={(state) => [styles.touchTarget, typeof style === 'function' ? style(state) : style]}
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
          color={kind === 'primary' ? '#fff' : colors.ink}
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
          props.pressed && { color: '#fff' },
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
        style={[styles.touchTarget, style, hasError && styles.invalid]}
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
      style={[styles.heading, centered && { maxWidth: '100%', textAlign: 'center' }]}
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
      style={styles.error}
    >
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

const styles = StyleSheet.create({
  touchTarget: { minWidth: 44, minHeight: 44 },
  productPhoto: {
    backgroundColor: colors.productSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  darkProductPhoto: { backgroundColor: colors.productSurfaceDark },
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
  buttonText: {
    color: '#fff',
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
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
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
});
