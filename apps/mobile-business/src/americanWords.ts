import { inUsa } from './american';

/**
 * American wording is not a language of its own: only the words that differ from `en` and `es`
 * are written down, and a word renamed there stops compiling here. A list is given whole.
 */
export type American<T> = T extends string
  ? string
  : T extends readonly unknown[]
    ? { readonly [K in keyof T]: American<T[K]> }
    : { readonly [K in keyof T]?: American<T[K]> };

function merged(words: unknown, own: unknown): unknown {
  if (typeof own !== 'object' || own === null || Array.isArray(own)) return own;
  const usual = words as Record<string, unknown>;
  return {
    ...usual,
    ...Object.fromEntries(
      Object.entries(own).map(([key, word]) => [key, merged(usual[key], word)]),
    ),
  };
}

/**
 * From now on `table.en` and `table.es` read the American way while a salon in the USA is open.
 * Everywhere else they are the very same objects as before.
 */
export function speakAmerican<T extends { en: unknown; es: unknown }>(
  table: T,
  own: { en?: American<NoInfer<T>['en']>; es?: American<NoInfer<T>['es']> },
): void {
  for (const language of ['en', 'es'] as const)
    if (own[language] !== undefined) changeInUsa(table, language, own[language]);
}

/** The same for one entry of a table in any language. */
export function changeInUsa<T, K extends keyof T>(
  table: T,
  key: K,
  words: American<NoInfer<T>[K]>,
): void {
  const usual = table[key];
  const before = Object.getOwnPropertyDescriptor(table, key)?.get;
  // Made when first read, so American words given earlier for the same entry stay.
  let american: T[K] | undefined;
  Object.defineProperty(table, key, {
    enumerable: true,
    configurable: true,
    get: () => (inUsa() ? (american ??= merged(before?.() ?? usual, words) as T[K]) : usual),
  });
}
