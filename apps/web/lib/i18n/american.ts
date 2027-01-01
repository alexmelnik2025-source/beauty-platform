/**
 * American wording is not a language of its own: only the words that differ from `en` are written
 * down (enUS.ts), and a word renamed there stops compiling here. A list is given whole.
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

export const americanWords = <T>(words: T, own: American<T>): T => merged(words, own) as T;

/** The address of a salon being set up in the USA, before its cabinet is open. */
export const US_ADDRESS = {
  address: 'Street address, apt/suite',
  postalCode: 'ZIP code',
  postalCodeInvalid: 'Check the ZIP code.',
} as const;
