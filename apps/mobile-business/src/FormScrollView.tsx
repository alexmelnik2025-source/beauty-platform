import {
  createContext,
  useCallback,
  useImperativeHandle,
  useRef,
  type ComponentRef,
  type Ref,
  type RefObject,
} from 'react';
import {
  Platform,
  ScrollView,
  TextInput,
  type ScrollViewInstance,
  type ScrollViewProps,
  type View,
} from 'react-native';

type Field = RefObject<ComponentRef<typeof View> | null>;
export const FocusedField = createContext<((field: Field | null) => void) | null>(null);

// The scroll viewport excludes the fixed actions and shrinks with the keyboard.
// Measure the whole field (including a wrapping error), not just its input.
export function FormScrollView({
  ref,
  onLayout,
  onScroll,
  ...props
}: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }) {
  const scroll = useRef<ScrollViewInstance>(null);
  useImperativeHandle(ref, () => scroll.current!);
  const focused = useRef<Field | null>(null);
  const height = useRef(0);
  const offset = useRef(0);

  const reveal = useCallback(() => {
    const view = scroll.current;
    const group = focused.current?.current;
    if (!view) return;
    if (Platform.OS === 'web') {
      (group as unknown as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const field = group ?? TextInput.State.currentlyFocusedInput();
    const content = view.getInnerViewRef();
    if (!field || !content || !height.current) return;
    field.measureLayout(content, (_, top, _width, size) => {
      if (
        view !== scroll.current ||
        field !== (focused.current?.current ?? TextInput.State.currentlyFocusedInput())
      )
        return;
      // Standalone TextInputs render their hint/error outside the input.
      const bottom = top + size + (group ? 8 : 80);
      if (top < offset.current || bottom > offset.current + height.current) {
        const y = Math.min(top - 8, Math.max(offset.current, bottom - height.current));
        view.scrollTo({ y: Math.max(0, y), animated: false });
      }
    });
  }, []);

  const focus = useCallback(
    (field: Field | null) => {
      focused.current = field;
      if (field) requestAnimationFrame(reveal);
    },
    [reveal],
  );

  return (
    <FocusedField.Provider value={focus}>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        {...props}
        onFocus={(event) => {
          props.onFocus?.(event);
          if (Platform.OS !== 'web' && !focused.current?.current) requestAnimationFrame(reveal);
        }}
        onScroll={(event) => {
          offset.current = event.nativeEvent.contentOffset.y;
          onScroll?.(event);
        }}
        onLayout={(event) => {
          height.current = event.nativeEvent.layout.height;
          onLayout?.(event);
          requestAnimationFrame(reveal);
        }}
      />
    </FocusedField.Provider>
  );
}
