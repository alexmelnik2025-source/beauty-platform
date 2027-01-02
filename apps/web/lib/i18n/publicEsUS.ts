import { american, type WordChanges } from './publicUS';
import { es } from './es';
import type { Dict } from './pl';

export { es };

/**
 * American Spanish (owner 01.01.2027): only the entries an American reads differently from
 * ./es, which stays as it is for everyone else. Not a language of its own. A renamed key does not
 * compile. Left out on purpose: tax, company numbers, legal texts and payment methods.
 */
export const ES_US: WordChanges<Dict> = {
  delivery: {
    street: 'Calle, número y apto.',
  },
  errors: {
    PHONE_REQUIRED: 'Ingrese su número de teléfono.',
    COUPON_EXPIRED: 'Este cupón ha vencido.',
    network: 'No hay conexión con el servidor. Verifique la conexión e inténtelo de nuevo.',
    CODE_EXPIRED: 'El código ha vencido. Envíe uno nuevo.',
  },
  auth: {
    forgotLead:
      'Ingrese el correo de su cuenta. Le enviaremos un enlace para crear una contraseña nueva.',
  },
  directory: {
    mapOffline:
      'No se ha podido cargar el mapa (OpenStreetMap): verifique la conexión. Los salones están en la lista.',
  },
  clientNav: {
    directoryHint: 'Elija un salón y toque «Reservar»: no hace falta cuenta.',
  },
  wishStep: {
    add: '+ Agregar preferencia',
    photosAdd: '＋ Agregar foto',
    photosTooMany: 'Puede agregar 3 fotos como máximo.',
  },
  booking: {
    addToCalendar: 'Agregar al calendario',
  },
  visits: {
    downloadDataHint:
      'Un archivo con los datos que los salones guardan sobre usted: ficha de cliente, consentimientos, citas y bonus.',
    couponProblem: {
      EXPIRED: 'vencido',
    },
    lead: 'Todas sus citas en todos los salones, sin contraseña. Ingrese el correo con el que reserva.',
  },
  visitProducts: {
    statusExpired: 'No recogido: la reserva ha vencido',
    add: '+ Agregar un producto a esta cita',
    offerTitle: '¿Agregar algo a la cita?',
  },
  voucherCheck: {
    open: '¿Tiene una tarjeta de regalo? Consulte el saldo',
    title: 'Consultar una tarjeta de regalo',
    hint: 'Escriba el código de la tarjeta de regalo para ver cuánto queda y hasta cuándo es válida.',
    code: 'Código de la tarjeta de regalo',
    notFound:
      'Este salón no tiene ninguna tarjeta de regalo con este código. Revise las letras y los números.',
    noEnd: 'Sin fecha de vencimiento',
    statusExpired: 'Vencida',
    payAtSalon: 'Con la tarjeta de regalo se paga en el salón, en la cita.',
  },
  favorites: {
    empty:
      'Aún no tiene salones favoritos. Abra un salón del catálogo y toque «♡ Agregar a favoritos».',
    add: '♡ Agregar a favoritos',
    tooMany: 'Ya tiene 100 salones favoritos. Quite uno para agregar otro.',
  },
  loyalty: {
    type_expire: 'Vencido',
    coupon_expired: 'vencido',
  },
};

export const americanEs: Dict = american(es, ES_US);
