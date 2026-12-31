import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Dimensions,
  Keyboard,
  Platform,
  TextInput,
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

export function revealGroup(
  group: ViewInstance,
  scroll: ScrollViewInstance,
  keyboardTop: number,
  field?: ViewInstance | null,
) {
  const box = group.getBoundingClientRect();
  const viewport = scroll.getBoundingClientRect();
  const margin = 8;
  const top = viewport.top + margin;
  const bottom = Math.min(viewport.bottom, keyboardTop) - margin;
  // Keep the start of a tall group visible unless wrapped instructions push the input below it.
  let delta = Math.min(box.top - top, Math.max(0, box.bottom - bottom));
  if (box.bottom - delta > bottom && field && group.contains(field)) {
    const input = field.getBoundingClientRect();
    // When scrolling past wrapped instructions, leave a margin above the newly revealed input.
    const context = input.bottom - delta > bottom ? margin : 0;
    if (box.bottom - input.top + context <= bottom - top) {
      delta = box.bottom - bottom;
    } else {
      delta = Math.max(delta, Math.min(input.top - top, input.bottom - bottom));
    }
  }
  if (delta) scroll.scrollTo({ y: Math.max(0, scroll.scrollTop + delta), animated: false });
}

// A fixed footer sits outside the form's ScrollView. Keep the action visible
// and reveal the focused input after the available scroll height changes.
export function useKeyboardFooter(layout: 'page' | 'modal' = 'page') {
  const footer = useRef<ViewInstance>(null);
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (Platform.OS === 'web') {
      const viewport = window.visualViewport;
      const updateInset = () => {
        const node = footer.current as unknown as HTMLElement | null;
        if (!node) return;
        const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
        // A sliding modal is translated during its opening animation. Its final edge is the window bottom.
        const edge = layout === 'modal' ? window.innerHeight : node.getBoundingClientRect().bottom;
        setInset(Math.max(0, edge - bottom));
      };
      const resize = () => {
        updateInset();
        requestAnimationFrame(() => {
          const node = footer.current as unknown as HTMLElement | null;
          const field = document.activeElement;
          if (node && field?.matches('input,textarea') && node.parentElement?.contains(field)) {
            field.scrollIntoView({ block: 'nearest' });
          }
        });
      };
      // A sheet can mount with the keyboard open. Panning changes offsetTop
      // without a resize, and should not force the user back to the input.
      updateInset();
      viewport?.addEventListener('scroll', updateInset);
      window.addEventListener('resize', resize);
      viewport?.addEventListener('resize', resize);
      return () => {
        viewport?.removeEventListener('scroll', updateInset);
        window.removeEventListener('resize', resize);
        viewport?.removeEventListener('resize', resize);
      };
    }
    if (layout === 'modal') return;
    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      const field = TextInput.State.currentlyFocusedInput();
      const scroll = field && parentScroll(field);
      if (field && scroll) revealGroup(field, scroll, event.endCoordinates.screenY);
    });
    // Android resizes the window. iOS reports the keyboard in screen coordinates.
    if (Platform.OS !== 'ios') return () => show.remove();
    const change = Keyboard.addListener('keyboardWillChangeFrame', (event) => {
      const box = footer.current?.getBoundingClientRect();
      if (!box) return;
      Keyboard.scheduleLayoutAnimation(event);
      setInset(Math.max(0, box.bottom - event.endCoordinates.screenY));
    });
    const hide = Keyboard.addListener('keyboardWillHide', () => setInset(0));
    return () => {
      show.remove();
      change.remove();
      hide.remove();
    };
  }, [layout]);
  return { footer, inset };
}

// An enclosing form may already keep the submit button and error in view together.
// In that case the input should not scroll independently of the form.
const InsideKeyboardSafe = createContext(false);

export function KeyboardSafe(props: {
  children: ReactNode;
  style?: ViewStyle;
  embedded?: boolean;
}) {
  const inside = useContext(InsideKeyboardSafe);
  if (inside) return <View style={props.style}>{props.children}</View>;
  return (
    <InsideKeyboardSafe.Provider value={true}>
      <KeyboardGroup {...props} />
    </InsideKeyboardSafe.Provider>
  );
}

function KeyboardGroup({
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
        const container = group as unknown as HTMLElement;
        const field = container.ownerDocument.activeElement;
        const height = window.visualViewport?.height ?? window.innerHeight;
        const target =
          field && container.contains(field) && container.getBoundingClientRect().height > height
            ? field
            : container;
        target.scrollIntoView({ block: 'center' });
        return;
      }
      const scroll = parentScroll(group);
      if (scroll)
        revealGroup(
          group,
          scroll,
          Keyboard.metrics()?.screenY ?? Infinity,
          TextInput.State.currentlyFocusedInput(),
        );
    });
  }, []);

  useEffect(() => {
    const scroll =
      embedded && Platform.OS === 'ios' && ref.current ? parentScroll(ref.current) : undefined;
    scroll?.setNativeProps({
      automaticallyAdjustKeyboardInsets: true,
      keyboardDismissMode: 'interactive',
    });
    const viewport = Platform.OS === 'web' ? window.visualViewport : undefined;
    viewport?.addEventListener('resize', reveal);
    const resize = Dimensions.addEventListener('change', reveal);
    const show = Keyboard.addListener('keyboardDidShow', reveal);
    return () => {
      viewport?.removeEventListener('resize', reveal);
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
