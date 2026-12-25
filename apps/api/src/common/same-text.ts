/**
 * Prisma's `contains`, `startsWith` and case-insensitive `equals` are LIKE, where "_" and "%" stand
 * for other characters: without the escapes, jan_k@ would also find janxk@.
 */
export const likeText = (text: string) => text.replace(/[\\%_]/g, '\\$&');

/** The same text in any letter case. */
export const sameText = (text: string) => ({
  equals: likeText(text),
  mode: 'insensitive' as const,
});

/** The text anywhere inside, in any letter case. */
export const hasText = (text: string) => ({
  contains: likeText(text),
  mode: 'insensitive' as const,
});
