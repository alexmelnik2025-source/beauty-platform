import { LANGUAGES } from '../common/enums.schemas';
import type { Language } from '../generated/prisma/client';

/**
 * Owner 01.01.2027: a salon speaks the languages its bookable specialists speak. The salon's own
 * old list only counts while none of them has chosen a language yet.
 */
export function salonLanguages(own: Language[], staff: Language[][]): Language[] {
  const spoken = new Set(staff.flat());
  const shown = spoken.size > 0 ? spoken : new Set(own);
  return LANGUAGES.filter((code) => shown.has(code));
}
