/** Some entries of a dictionary: a renamed or removed key does not compile. */
export type WordChanges<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly unknown[]
    ? T
    : T extends object
      ? { [K in keyof T]?: WordChanges<T[K]> }
      : T;

/** The dictionary with its American entries in place of the usual ones; `base` is not changed. */
export function american<T>(base: T, changes: NoInfer<WordChanges<T>>): T {
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes))
    return changes as T;
  const result = { ...base };
  for (const key of Object.keys(changes) as (keyof T)[])
    result[key] = american(base[key], (changes as { [K in keyof T]: WordChanges<T[K]> })[key]);
  return result;
}
