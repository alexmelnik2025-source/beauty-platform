/**
 * The same address in any letter case. Prisma compares with ILIKE here, where "_" and "%" stand
 * for other characters: without the escapes, jan_k@ would also find janxk@.
 */
export const sameEmail = (email: string) => ({
  equals: email.replace(/[\\%_]/g, '\\$&'),
  mode: 'insensitive' as const,
});
