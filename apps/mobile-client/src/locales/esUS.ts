import type { WordChanges } from '../us';
import type { Dictionary } from './pl';

/**
 * American Spanish (owner 01.01.2027): only the entries an American reads differently from
 * ./es, which stays as it is for everyone else. Not a language of its own. A renamed key does not
 * compile. Left out on purpose: tax, company numbers, legal texts and payment methods.
 */
export const ES_US: WordChanges<Dictionary> = {
  signIn: {
    subtitle:
      'Todas sus citas en todos los salones, sin contraseña ni registro. Ingrese el correo con el que reserva.',
    badEmail: 'Ingrese un correo electrónico, p. ej. anna@example.com.',
  },
  visits: {
    downloadDataHint:
      'Un archivo con los datos que los salones guardan sobre usted: ficha de cliente, consentimientos, citas y bonus.',
  },
  visit: {
    couponProblem: {
      EXPIRED: 'vencido',
    },
    calendarAdded: 'Agregado al calendario',
    addToCalendar: 'Agregar al calendario',
  },
  bonuses: {
    tab: 'Billetera',
    type: {
      expire: 'Vencido',
    },
    coupon: {
      expired: 'vencido',
    },
  },
  wishStep: {
    add: '+ Agregar preferencia',
    photosAdd: '＋ Agregar foto',
    photosTooMany: 'Puede agregar 3 fotos como máximo.',
  },
  book: {
    signInToBook: 'Ingrese su correo para iniciar sesión con un código y terminar la reserva.',
    badName: 'Ingrese su nombre y apellidos.',
    badPhone: 'Ingrese un teléfono, p. ej. +1 212-555-0123.',
    badEmail: 'Ingrese un correo electrónico, p. ej. anna@example.com.',
  },
  shop: {
    empty: 'Los salones aún no han agregado productos.',
  },
  catalog: {
    mapOffline:
      'No se ha podido cargar el mapa (OpenStreetMap). Verifique la conexión. Los salones están en la lista de abajo.',
  },
  voucherCheck: {
    another: 'Verificar otro código',
    open: '¿Tiene una tarjeta de regalo? Verifique el saldo',
    title: 'Tarjeta de regalo',
    hint: 'Ingrese el código para ver el saldo',
    code: 'Código de la tarjeta de regalo',
    check: 'Verificar',
    notFound:
      'Este salón no tiene ninguna tarjeta de regalo con ese código. Revise las letras y los números.',
    noEnd: 'Sin fecha de vencimiento',
    statusExpired: 'Vencida',
  },
  salon: {
    voucherTitle: 'Tengo una tarjeta de regalo',
    voucherHint: 'Verificar el saldo',
  },
  favorites: {
    add: '♡ Agregar a favoritos',
    tooMany: 'Ya tiene 100 salones favoritos. Quite uno para agregar otro.',
  },
  waitlist: {
    nameNeeded: 'Ingrese su nombre y apellidos.',
  },
  visitProducts: {
    statusExpired: 'No recogido: la reserva ha vencido',
    add: '+ Agregar un producto a esta cita',
  },
  error: {
    network: 'Sin conexión con el servidor. Verifique la conexión e inténtelo de nuevo.',
  },
};
