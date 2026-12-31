import { Button, Card } from './ui';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useState,
  type ReactNode,
  useImperativeHandle,
  useRef,
  type ComponentRef,
  type ComponentProps,
  type Ref,
  type RefObject,
} from 'react';
import {
  Keyboard,
  Platform,
  ScrollView,
  TextInput,
  type ScrollViewInstance,
  type ScrollViewProps,
  View,
  type ViewProps,
} from 'react-native';

type Field = RefObject<ComponentRef<typeof View> | null>;
export const FocusedField = createContext<((field: Field | null, form?: string) => void) | null>(
  null,
);

// A list may contain several independent editors. Only move the active
// editor's submit button out of the list while the keyboard takes space.
const ActiveForm = createContext<string | null>(null);
const FormId = createContext<string | null>(null);
const Footer = createContext<((action: ReactNode) => void) | null>(null);

export function FormSection({ children }: { children: ReactNode }) {
  const id = useId();
  const focus = useContext(FocusedField);
  const track = useCallback(
    (field: Field | null, form = id) => {
      focus?.(field, form);
    },
    [focus, id],
  );
  return (
    <FormId.Provider value={id}>
      <FocusedField.Provider value={track}>{children}</FocusedField.Provider>
    </FormId.Provider>
  );
}

export function FormCard({ children }: { children: ReactNode }) {
  return (
    <FormSection>
      <Card>{children}</Card>
    </FormSection>
  );
}

export function FormView(props: ViewProps) {
  return (
    <FormSection>
      <View {...props} />
    </FormSection>
  );
}

export function FormButton(props: ComponentProps<typeof Button>) {
  const id = useContext(FormId);
  const active = useContext(ActiveForm);
  const display = useContext(Footer);
  const docked = display && id && active === id;
  useLayoutEffect(() => {
    if (!docked) return;
    display(<Button {...props} />);
    return () => display(null);
  }, [props, display, docked]);
  return docked ? null : <Button {...props} />;
}

// Include custom validation messages in the measured area, as FormField does.
export function FormGroup(props: ViewProps) {
  const group = useRef<ComponentRef<typeof View>>(null);
  const focused = useRef(false);
  const focus = useContext(FocusedField);
  // On web a new validation message can grow the row before ResizeObserver
  // fires. Scroll the whole group into place before that frame is painted.
  useLayoutEffect(() => {
    if (Platform.OS === 'web' && focused.current) focus?.(group);
  }, [focus, props.children]);
  return (
    <View
      {...props}
      ref={group}
      collapsable={false}
      onFocus={(event) => {
        props.onFocus?.(event);
        focused.current = true;
        focus?.(group);
      }}
      onBlur={(event) => {
        props.onBlur?.(event);
        focused.current = false;
        focus?.(null);
      }}
      onLayout={(event) => {
        props.onLayout?.(event);
        if (focused.current) focus?.(group);
      }}
    />
  );
}

export function renderFormScroll(props: ScrollViewProps) {
  return <FormScrollView {...props} />;
}

// The scroll viewport excludes the fixed actions and shrinks with the keyboard.
// Measure the whole field (including a wrapping error), not just its input.
export function FormScrollView({
  ref,
  onLayout,
  onScroll,
  ...props
}: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }) {
  const [selected, select] = useState<string | null>(null);
  const [action, display] = useState<ReactNode>(null);
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') {
      // The web preview simulates a docked keyboard by resizing the viewport.
      let width = window.innerWidth;
      let height = window.innerHeight;
      const resize = () => {
        if (width !== window.innerWidth) {
          width = window.innerWidth;
          height = window.innerHeight;
        }
        height = Math.max(height, window.innerHeight);
        setKeyboard(window.innerHeight < height);
      };
      window.addEventListener('resize', resize);
      return () => window.removeEventListener('resize', resize);
    }
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const scroll = useRef<ScrollViewInstance>(null);
  useImperativeHandle(ref, () => scroll.current!);
  const focused = useRef<Field | null>(null);
  const height = useRef(0);
  const offset = useRef(0);

  const measurement = useRef(0);
  const reveal = useCallback(() => {
    // Layout callbacks can arrive out of order as the keyboard resizes the same field.
    const request = ++measurement.current;
    const view = scroll.current;
    const group = focused.current?.current;
    if (!view) return;
    if (Platform.OS === 'web') {
      const target = group as unknown as HTMLElement | null;
      const viewport = view as unknown as HTMLElement;
      if (target && viewport.contains(target)) {
        target.scrollIntoView({ block: 'nearest' });
        // 'nearest' can leave the input above the viewport when the error
        // spans both edges. Keep the editing area visible in that case.
        const active = document.activeElement;
        if (
          active &&
          target.contains(active) &&
          target.getBoundingClientRect().height > viewport.clientHeight
        )
          active.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    const field = group ?? TextInput.State.currentlyFocusedInput();
    const content = view.getInnerViewRef();
    if (!field || !content || !height.current) return;
    field.measureLayout(content, (_, top, _width, size) => {
      if (
        request !== measurement.current ||
        view !== scroll.current ||
        field !== (focused.current?.current ?? TextInput.State.currentlyFocusedInput())
      )
        return;
      // A wrapped label can push the input below the viewport when the
      // whole group cannot fit. In that case prioritize the editing area.
      if (group && size > height.current) {
        const input = TextInput.State.currentlyFocusedInput();
        if (input) {
          input.measureLayout(content, (_, inputTop) => {
            if (
              request !== measurement.current ||
              view !== scroll.current ||
              group !== focused.current?.current ||
              input !== TextInput.State.currentlyFocusedInput() ||
              inputTop < top ||
              inputTop >= top + size
            )
              return;
            // Keep as much of the error below the input as will fit.
            const y = Math.min(inputTop, top + size - height.current);
            if (y !== offset.current) view.scrollTo({ y: Math.max(0, y), animated: false });
          });
          return;
        }
      }
      // Standalone TextInputs render their hint/error outside the input.
      const bottom = top + size + (group ? 8 : 80);
      if (top < offset.current || bottom > offset.current + height.current) {
        // Give up padding before clipping a wrapped validation message.
        const inset = Math.min(8, Math.max(0, height.current - size));
        const y = Math.min(top - inset, Math.max(offset.current, bottom - height.current));
        view.scrollTo({ y: Math.max(0, y), animated: false });
      }
    });
  }, []);

  const focus = useCallback(
    (field: Field | null, form?: string) => {
      if (field) select(form ?? null);
      focused.current = field;
      if (!field) return;
      if (Platform.OS === 'web') reveal();
      else requestAnimationFrame(reveal);
    },
    [reveal],
  );

  return (
    <ActiveForm.Provider value={keyboard ? selected : null}>
      <Footer.Provider value={display}>
        <FocusedField.Provider value={focus}>
          <ScrollView
            ref={scroll}
            keyboardDismissMode="interactive"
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
        {action ? <View style={{ padding: 8 }}>{action}</View> : null}
      </Footer.Provider>
    </ActiveForm.Provider>
  );
}
