import React, { type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWindowDimensions } from 'react-native';
import { CalendarTimePicker, TimeWheels } from '../src/CalendarTimePicker';
import { parseDayHours } from '../src/hours';
import { DICTIONARIES } from '../src/i18n';

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: vi.fn(() => ({ width: 390, height: 800, scale: 1, fontScale: 1 })),
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.pl;
const { hours, minutes } = t.touch;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type ButtonProps = Pick<
  React.HTMLAttributes<HTMLButtonElement>,
  'role' | 'aria-label' | 'aria-pressed' | 'tabIndex'
> & {
  onKeyDown(event: object): void;
  onClick(event: object): void;
};

// Keep React Native Web's keyboard handlers. Only supply the document that receives keyup.
function wheels(value: string, step: number, end = true) {
  const label = end ? t.touch.end : t.touch.start;
  const onChange = vi.fn<(next: string) => void>();
  const elements = vi.spyOn(React, 'createElement');
  const html = renderToStaticMarkup(
    React.createElement(TimeWheels, { t, label, value, step, end, onChange }),
  );
  const calls = elements.mock.calls as [unknown, ButtonProps | null][];
  elements.mockRestore();

  function button(name: string) {
    const entry = calls.find(
      ([tag, props]) =>
        typeof tag === 'string' && props?.['aria-label'] === name && props.role === 'button',
    );
    if (!entry) throw new Error('Missing button: ' + name);
    const [tag, props] = entry;
    expect(Number(props!.tabIndex)).toBe(0);
    return { tag, props: props! };
  }

  function choose(name: string, key: 'Enter' | ' ') {
    const { tag, props } = button(name);
    const target = {
      tagName: tag,
      getAttribute: (attr: string) => (attr === 'role' ? props.role : null),
    };
    const event = {
      key,
      target,
      nativeEvent: { type: 'keydown' },
      persist: vi.fn(),
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    const addEventListener = vi.fn<(type: string, handler: (event: object) => void) => void>();
    vi.stubGlobal('document', { addEventListener, removeEventListener: vi.fn() });
    props.onKeyDown(event);
    expect(tag).toBe('button');
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    const release = addEventListener.mock.calls.find(([type]) => type === 'keyup')?.[1];
    if (!release) throw new Error('No keyboard release handler');
    // Native buttons activate on Enter down and Space up.
    const click = () => props.onClick({ altKey: false, detail: 0, stopPropagation: vi.fn() });
    if (key === 'Enter') click();
    release({ key, target });
    if (key === ' ') click();
    expect(onChange).toHaveBeenCalledTimes(1);
    return onChange.mock.calls[0]![0];
  }
  return { html, button, choose };
}

it.each([5, 15])(
  'moves the accessible selection off a saved minute with a %i-minute step',
  (step) => {
    const start = wheels('09:03', step, false);
    expect(start.button(minutes + ' 3').props['aria-pressed']).toBe(true);
    expect(start.button(minutes + ' ' + step).props['aria-pressed']).toBe(false);
    const next = start.choose(minutes + ' ' + step, ' ');
    expect(next).toBe(step === 5 ? '09:05' : '09:15');
    const updated = wheels(next, step, false);
    expect(updated.html).not.toContain('aria-label="' + minutes + ' 3"');
    expect(updated.button(minutes + ' ' + step).props['aria-pressed']).toBe(true);
    expect(updated.button(hours + ' 9').props['aria-pressed']).toBe(true);
  },
);

it('rejects an earlier closing time and accepts the corrected salon hours up to midnight', () => {
  const early = wheels('23:55', 5).choose(hours + ' 22', 'Enter');
  expect(early).toBe('22:55');
  expect(parseDayHours('23:50–' + early)).toBeNull();
  const midnight = wheels(early, 5).choose(hours + ' 24', ' ');
  expect(parseDayHours('23:50–' + midnight)).toEqual([{ start: '23:50', end: '24:00' }]);
  const end = wheels(midnight, 5);
  expect(end.button(hours + ' 24').props['aria-pressed']).toBe(true);
  const zero = end.choose(hours + ' 0', 'Enter');
  expect(zero).toBe('00:00');
  expect(parseDayHours('23:50–' + zero)).toBeNull();
});

it('keeps the closing time selected when switching the desktop picker from 5 to 15 minutes', () => {
  function options(step: number, value: string) {
    vi.mocked(useWindowDimensions).mockReturnValueOnce({
      width: 700,
      height: 600,
      scale: 1,
      fontScale: 1,
    });
    const html = renderToStaticMarkup(
      React.createElement(CalendarTimePicker, {
        t,
        label: t.touch.end,
        end: true,
        step,
        value,
        disabled: false,
        onChange: vi.fn(),
      }),
    );
    expect(html).toContain('<select aria-label="' + t.touch.end + '"');
    expect(html).not.toContain('disabled');
    const choices = [...html.matchAll(/<option value="([^"]+)"([^>]*)>/g)];
    expect(
      choices.filter(([, , attrs]) => attrs?.includes('selected')).map(([, time]) => time),
    ).toEqual([value]);
    return choices.map(([, time]) => time);
  }
  expect(options(5, '23:55').slice(-4)).toEqual(['23:45', '23:50', '23:55', '24:00']);
  expect(options(15, '23:55').slice(-3)).toEqual(['23:45', '23:55', '24:00']);
  expect(options(15, '24:00').slice(-2)).toEqual(['23:45', '24:00']);
});
