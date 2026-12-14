import type { Locale } from '../api';

export const waitlistWords = {
  pl: {
    toggle: 'Tylko w wybranych godzinach',
    from: 'Od',
    to: 'Do',
    invalid: '„Do” musi być co najmniej 30 minut po „Od”.',
    lead: 'Gdy zwolni się termin, masz 30 minut na potwierdzenie.',
  },
  en: {
    toggle: 'Only at certain hours',
    from: 'From',
    to: 'To',
    invalid: '“To” must be at least 30 minutes after “From”.',
    lead: 'When a time opens up, you have 30 minutes to confirm.',
  },
  uk: {
    toggle: 'Лише в певні години',
    from: 'Від',
    to: 'До',
    invalid: '«До» має бути щонайменше на 30 хвилин пізніше за «Від».',
    lead: 'Коли звільниться час, у вас буде 30 хвилин на підтвердження.',
  },
  ru: {
    toggle: 'Только в определённые часы',
    from: 'С',
    to: 'До',
    invalid: '«До» должно быть минимум на 30 минут позже, чем «С».',
    lead: 'Когда освободится время, у вас будет 30 минут на подтверждение.',
  },
  sq: {
    toggle: 'Vetëm në orë të caktuara',
    from: 'Nga',
    to: 'Deri',
    invalid: '“Deri” duhet të jetë të paktën 30 minuta pas “Nga”.',
    lead: 'Kur të lirohet një orar, ke 30 minuta për ta konfirmuar.',
  },
  tr: {
    toggle: 'Yalnızca belirli saatlerde',
    from: 'Başlangıç',
    to: 'Bitiş',
    invalid: '“Bitiş”, “Başlangıç”tan en az 30 dakika sonra olmalı.',
    lead: 'Bir saat boşaldığında onaylamak için 30 dakikanız olur.',
  },
} satisfies Record<Locale, Record<'toggle' | 'from' | 'to' | 'invalid' | 'lead', string>>;
