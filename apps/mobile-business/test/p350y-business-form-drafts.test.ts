import {
  act,
  createContext,
  createElement as h,
  Fragment,
  useContext,
  useLayoutEffect,
  useImperativeHandle,
  type Ref,
  type ReactNode,
} from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createDraftStore,
  FormDrafts,
  restoreSalonDrafts,
  useClearFormDraft,
  useFormDraft,
} from '../src/formDrafts';
import { FormButton, FormGroup, FormScrollView, FormSection } from '../src/FormScrollView';

type Root = { render(node: ReactNode): void; unmount(): void };
let root: Root;
const screen = {
  HTMLIFrameElement: class {},
  innerWidth: 320,
  innerHeight: 640,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
};

beforeEach(async () => {
  const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
    'react-dom/client',
  );
  editors.clear();
  focus.clear();
  screen.innerHeight = 640;
  screen.addEventListener.mockClear();
  vi.stubGlobal('window', screen);
  vi.stubGlobal('document', { activeElement: input });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const inline = createContext(false);
const focus = new Map<string, () => void>();
type Action = { label: string; a11yLabel: string; onPress(): void };
const actions = new Map<string, Action>();

type Box = {
  children?: ReactNode;
  ref?: Ref<object>;
  testID?: string;
  onFocus(): void;
  onLayout(): void;
};
const layout = new Map<string, () => void>();
const input = { scrollIntoView: vi.fn() };
const group = {
  scrollIntoView: vi.fn(),
  contains: (node: unknown) => node === input,
  getBoundingClientRect: () => ({ height: 300 }),
};
const viewport = {
  get clientHeight() {
    return screen.innerHeight;
  },
  contains: (node: unknown) => node === group,
};

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  ScrollView({ children, ref }: Box) {
    useImperativeHandle(ref, () => viewport);
    return h(inline.Provider, { value: true }, children);
  },
  View({ testID, onFocus, onLayout, children, ref }: Box) {
    useImperativeHandle(ref, () => group);
    if (testID) {
      focus.set(testID, onFocus);
      layout.set(testID, onLayout);
    }
    return children;
  },
}));

vi.mock('../src/ui', () => ({
  Button(props: Action) {
    const position = useContext(inline) ? props.label : 'footer';
    useLayoutEffect(() => {
      actions.set(position, props);
      return () => {
        actions.delete(position);
      };
    }, [position, props]);
    return null;
  },
}));

function useEditor(id: string, initial: string) {
  const [name, rename] = useFormDraft(id + '.name', initial);
  const [note, annotate] = useFormDraft(id + '.note', 'Default note');
  const saved = useClearFormDraft(id + '.');
  return { name, rename, note, annotate, saved };
}

const editors = new Map<string, ReturnType<typeof useEditor>>();
function Editor({ id, initial }: { id: string; initial: string }) {
  const editor = useEditor(id, initial);
  editors.set(id, editor);
  return h(FormSection, {
    children: h(
      Fragment,
      null,
      h(FormGroup, { testID: id }),
      h(FormButton, { label: id, a11yLabel: 'Save ' + id, onPress: editor.saved }),
    ),
  });
}

function salon(store = createDraftStore()) {
  return (initial?: string) => {
    const children =
      initial === undefined
        ? null
        : h(FormScrollView, {}, h(Editor, { id: 'A', initial }), h(Editor, { id: 'B', initial }));
    act(() => root.render(h(FormDrafts, { store, children })));
  };
}

it('restores a partially edited form after leaving and accepts new defaults after saving while away', async () => {
  const records = new Map<string, string>();
  const unavailable = () => {
    throw new Error('Storage unavailable');
  };
  const removeItem = vi
    .fn((key: string) => records.delete(key))
    .mockImplementationOnce(unavailable)
    .mockImplementationOnce(unavailable);
  vi.stubGlobal('localStorage', {
    get length() {
      return records.size;
    },
    key: (index: number) => [...records.keys()][index] ?? null,
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => records.set(key, value),
    removeItem,
  });
  const open = () => restoreSalonDrafts('user', 'org', 'location');
  const visit = salon(await open());
  visit('First');
  act(() => editors.get('A')!.rename(''));
  visit();
  visit('Updated');
  expect(editors.get('A')!.name).toBe('');
  act(() => editors.get('A')!.rename('Corrected'));
  const acknowledge = editors.get('A')!.saved;
  visit();
  act(acknowledge);
  visit('Canonical');
  expect(editors.get('A')!.name).toBe('Canonical');
  // Both attempts to remove the saved field failed. Editing a sibling retries cleanup.
  expect(records.size).toBe(1);
  act(() => editors.get('B')!.rename('Keep'));
  visit();
  salon(await open())('Fresh');
  expect(editors.get('A')!.name).toBe('Fresh');
  expect(editors.get('B')!.name).toBe('Keep');
});

it('applies duplicate late acknowledgements to unchanged fields of the original editor only', () => {
  const visit = salon();
  visit('First');
  act(() => {
    editors.get('A')!.rename('Submitted');
    editors.get('A')!.annotate('Old note');
    editors.get('B')!.rename('Other draft');
  });
  const acknowledge = editors.get('A')!.saved;
  visit();
  visit('Updated');
  act(() => editors.get('A')!.annotate((note) => note + ' continued'));
  act(acknowledge);
  expect(editors.get('A')!.name).toBe('Updated');
  act(() => editors.get('A')!.rename('Submitted'));
  act(acknowledge);
  visit();
  visit('New default');
  expect(editors.get('A')!).toMatchObject({ name: 'Submitted', note: 'Old note continued' });
  expect(editors.get('B')!.name).toBe('Other draft');
});

it('moves the labelled save action between siblings at 320 px and restores it on keyboard dismissal', () => {
  const visit = salon();
  visit('Initial');
  const resize = screen.addEventListener.mock.calls.findLast(([event]) => event === 'resize')![1];
  act(() => {
    editors.get('A')!.rename('Keep');
    editors.get('B')!.rename('Save');
    focus.get('A')!();
  });
  input.scrollIntoView.mockClear();
  screen.innerHeight = 260;
  act(() => resize());
  // At 200% text size the 300 px group fits only before the keyboard opens.
  act(() => layout.get('A')!());
  expect(input.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  expect(actions.get('footer')?.a11yLabel).toBe('Save A');
  expect(actions.has('A')).toBe(false);
  expect(actions.has('B')).toBe(true);
  act(() => focus.get('B')!());
  expect(actions.get('footer')?.a11yLabel).toBe('Save B');
  expect(actions.has('B')).toBe(false);
  expect(actions.has('A')).toBe(true);
  act(() => actions.get('footer')!.onPress());
  expect(editors.get('B')!.name).toBe('Initial');
  expect(editors.get('A')!.name).toBe('Keep');
  screen.innerHeight = 640;
  act(() => resize());
  expect([...actions.keys()].sort()).toEqual(['A', 'B']);
  visit();
  expect(screen.removeEventListener).toHaveBeenCalledWith('resize', resize);
});
