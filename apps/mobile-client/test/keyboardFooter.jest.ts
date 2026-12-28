import { afterEach, expect, jest, test } from '@jest/globals';
import { useKeyboardFooter } from '../src/KeyboardSafe';

const mockInset = jest.fn();
let mockCleanup: (() => void) | undefined;
jest.mock('react', () => ({
  createContext: jest.fn(),
  useRef: () => ({ current: { getBoundingClientRect: () => ({ bottom: 760 }) } }),
  useState: () => [0, mockInset],
  useEffect: (effect: () => () => void) => {
    mockCleanup = effect();
  },
}));
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));

function mount(layout: 'page' | 'modal') {
  const visualViewport = Object.assign(new EventTarget(), { height: 480, offsetTop: 0 });
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), { innerHeight: 800, visualViewport }),
    requestAnimationFrame: jest.fn(),
  });
  useKeyboardFooter(layout);
  return visualViewport;
}

afterEach(() => {
  mockCleanup?.();
  mockInset.mockClear();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
});

test('the voucher sheet accounts for a keyboard already open at mount', () => {
  mount('modal');
  expect(mockInset).toHaveBeenLastCalledWith(320);
});

test('the booking footer follows viewport panning even when keyboard height stays fixed', () => {
  const viewport = mount('page');
  viewport.dispatchEvent(new Event('resize'));
  expect(mockInset).toHaveBeenLastCalledWith(280);
  viewport.offsetTop = 100;
  viewport.dispatchEvent(new Event('scroll'));
  expect(mockInset).toHaveBeenLastCalledWith(180);
  mockCleanup?.();
  mockCleanup = undefined;
  mockInset.mockClear();
  viewport.dispatchEvent(new Event('scroll'));
  expect(mockInset).not.toHaveBeenCalled();
});
