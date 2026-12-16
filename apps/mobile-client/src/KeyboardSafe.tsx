import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import {
  Dimensions,
  Keyboard,
  Platform,
  View,
  type ViewInstance,
  type ScrollViewInstance,
  type ViewStyle,
} from 'react-native';

// Embedded forms share the screen's existing vertical ScrollView. RN exposes
// its imperative methods on the native element in the parentElement chain.
function parentScroll(group: ViewInstance) {
  for (let node = group.parentElement; node; node = node.parentElement) {
    if ('getScrollResponder' in node) return node as ScrollViewInstance;
  }
}

export function revealGroup(group: ViewInstance, scroll: ScrollViewInstance, keyboardTop: number) {
  const box = group.getBoundingClientRect();
  const viewport = scroll.getBoundingClientRect();
  const top = viewport.top + 8;
  const bottom = Math.min(viewport.bottom, keyboardTop) - 8;
  // Prefer the input at the start if a long error exceeds the viewport.
  const delta = Math.min(box.top - top, Math.max(0, box.bottom - bottom));
  if (delta) scroll.scrollTo({ y: Math.max(0, scroll.scrollTop + delta), animated: false });
}

export function KeyboardSafe({
  children,
  style,
  embedded = false,
}: {
  children: ReactNode;
  style?: ViewStyle;
  embedded?: boolean;
}) {
  const ref = useRef<ViewInstance>(null);
  const focused = useRef(false);
  const reveal = useCallback(() => {
    if (!focused.current) return;
    requestAnimationFrame(() => {
      const group = ref.current;
      if (!group || !focused.current) return;
      if (Platform.OS === 'web') {
        (group as unknown as HTMLElement).scrollIntoView({ block: 'center' });
        return;
      }
      const scroll = parentScroll(group);
      if (scroll) revealGroup(group, scroll, Keyboard.metrics()?.screenY ?? Infinity);
    });
  }, []);

  useEffect(() => {
    const scroll =
      embedded && Platform.OS === 'ios' && ref.current ? parentScroll(ref.current) : undefined;
    scroll?.setNativeProps({
      automaticallyAdjustKeyboardInsets: true,
      keyboardDismissMode: 'interactive',
    });
    const resize = Dimensions.addEventListener('change', reveal);
    const show = Keyboard.addListener('keyboardDidShow', reveal);
    return () => {
      resize.remove();
      show.remove();
      scroll?.setNativeProps({
        automaticallyAdjustKeyboardInsets: false,
        keyboardDismissMode: 'none',
      });
    };
  }, [embedded, reveal]);

  return (
    <View
      ref={ref}
      collapsable={false}
      style={style}
      onLayout={reveal}
      onFocus={() => {
        focused.current = true;
        reveal();
      }}
      onBlur={() => {
        focused.current = false;
      }}
    >
      {children}
    </View>
  );
}
