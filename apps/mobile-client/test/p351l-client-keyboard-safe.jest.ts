import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useImperativeHandle, type Ref } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mockDimensions = new EventTarget();
const mockKeyboard = new EventTarget();
const mockPlatform = { OS: 'web' };
function listen(target: EventTarget) {
  return (name: string, callback: EventListener) => {
    target.addEventListener(name, callback);
    return { remove: () => target.removeEventListener(name, callback) };
  };
}

const field = { scrollIntoView: jest.fn() };
const viewport = Object.assign(new EventTarget(), { width: 320, height: 568 });
const mockGroup = {
  ownerDocument: { activeElement: field },
  contains: (node: unknown) => node === field,
  // At 200% text size the instructions and error wrap in portrait.
  getBoundingClientRect: () => ({ height: viewport.width === 320 ? 360 : 200 }),
  scrollIntoView: jest.fn(),
};
type GroupProps = { ref: Ref<typeof mockGroup>; onFocus(): void; onBlur(): void };
let mockHandlers: GroupProps;
jest.mock('react-native', () => ({
  Platform: mockPlatform,
  Dimensions: { addEventListener: listen(mockDimensions) },
  Keyboard: { addListener: listen(mockKeyboard), scheduleLayoutAnimation: jest.fn() },
  View(props: GroupProps) {
    useImperativeHandle(props.ref, () => mockGroup);
    mockHandlers = props;
    return null;
  },
}));

const { KeyboardSafe, useKeyboardFooter } =
  jest.requireActual<typeof import('../src/KeyboardSafe')>('../src/KeyboardSafe');
let root: Root;
const frames: Array<() => void> = [];
function flushFrames() {
  for (const frame of frames.splice(0)) frame();
}

async function mount(element: React.ReactElement) {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: { visualViewport: viewport },
    requestAnimationFrame: (frame: () => void) => frames.push(frame),
  });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  await act(async () => root.render(element));
}

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ['window', 'IS_REACT_ACT_ENVIRONMENT', 'requestAnimationFrame']) {
    Reflect.deleteProperty(globalThis, key);
  }
  frames.length = 0;
  jest.clearAllMocks();
});

it('switches between the whole form and its input as a 320 px viewport changes at 200% text', async () => {
  mockPlatform.OS = 'web';
  await mount(h(KeyboardSafe, { children: null }));
  mockHandlers.onFocus();
  flushFrames();
  expect(mockGroup.scrollIntoView).toHaveBeenCalledTimes(1);

  viewport.height = 260;
  viewport.dispatchEvent(new Event('resize'));
  flushFrames();
  expect(field.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
  expect(mockGroup.scrollIntoView).toHaveBeenCalledTimes(1);

  Object.assign(viewport, { width: 568, height: 220 });
  mockDimensions.dispatchEvent(new Event('change'));
  flushFrames();
  expect(mockGroup.scrollIntoView).toHaveBeenCalledTimes(2);
  expect(field.scrollIntoView).toHaveBeenCalledTimes(1);

  // The keyboard closes and focus leaves before the pending frame runs.
  viewport.height = 320;
  viewport.dispatchEvent(new Event('resize'));
  mockHandlers.onBlur();
  flushFrames();
  expect(mockGroup.scrollIntoView).toHaveBeenCalledTimes(2);
  expect(field.scrollIntoView).toHaveBeenCalledTimes(1);
});

it('remeasures the iOS footer after rotation and clears its inset on keyboard dismissal', async () => {
  mockPlatform.OS = 'ios';
  let bottom = 568;
  let inset = 0;
  function Footer() {
    const state = useKeyboardFooter();
    useImperativeHandle(
      state.footer,
      () =>
        ({
          getBoundingClientRect: () => ({ bottom }),
        }) as NonNullable<typeof state.footer.current>,
    );
    inset = state.inset;
    return null;
  }
  await mount(h(Footer));
  async function changeFrame(screenY: number) {
    await act(async () => {
      mockKeyboard.dispatchEvent(
        Object.assign(new Event('keyboardWillChangeFrame'), {
          endCoordinates: { screenY },
        }),
      );
    });
  }
  await changeFrame(308);
  expect(inset).toBe(260);
  bottom = 320;
  await changeFrame(160);
  expect(inset).toBe(160);
  await act(async () => {
    mockKeyboard.dispatchEvent(new Event('keyboardWillHide'));
  });
  expect(inset).toBe(0);
});
