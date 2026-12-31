/**
 * What the log may say about an unexpected error: its type, its code and where in the code it
 * happened. Never the message: it can quote a whole request with names, phones, codes or keys.
 */
export function safeError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const { code } = error as { code?: unknown };
  const known = typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? ` ${code}` : '';
  const type = /^[A-Za-z]{1,60}$/.test(error.constructor.name) ? error.constructor.name : 'Error';
  // The stack starts with the message, which can have lines of its own.
  const stack = error.stack ?? '';
  const start = error.message ? stack.indexOf(error.message) : 0;
  const end = start + error.message.length;
  // Only a message right after the type, up to the end of its line, is surely the whole of it.
  const whole =
    start >= 0 && !stack.slice(0, start).includes('\n') && /^(\n|$)/.test(stack.slice(end));
  const frames = (whole || !error.message ? stack.slice(end) : '')
    .split('\n')
    .filter((line) => /^\s+at .+:\d+:\d+\)?$/.test(line))
    .slice(0, 8);
  return [type + known, ...frames].join('\n');
}
