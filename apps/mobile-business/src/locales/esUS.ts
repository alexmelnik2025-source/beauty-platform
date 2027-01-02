import type { American } from '../americanWords';
import type { Dictionary } from './pl';

/** The words of a salon in the USA that differ from `es`. Taxes and legal texts are not here. */
export const esUS: American<Dictionary> = {
  accounting: {
    split: 'Separar servicios y productos',
    products: 'Productos',
  },
  checkout: {
    voucher: 'Tarjeta de regalo',
    code: 'Código de la tarjeta de regalo',
    invalidVoucher: 'Revise el código, el vencimiento y el saldo de la tarjeta de regalo.',
    needCame:
      'Podrá agregar servicios, productos y bonus tras confirmar la asistencia del cliente.',
    plainOnly:
      'Con este método de pago no puede agregar servicios ni descuentos ni modificar la propina aquí. Elija otro método.',
    changed: 'El importe ha cambiado. Revíselo y vuelva a tocar.',
    onVoucher: '{amount} en la tarjeta de regalo',
    voucherEmpty: 'Esta tarjeta de regalo ya no tiene saldo.',
    voucherChanged: 'El saldo de la tarjeta de regalo ha cambiado. Revíselo y vuelva a tocar.',
    partVoucher: 'Pagar parte con una tarjeta de regalo',
  },
  shipping: {
    price: 'Costo del envío',
    invalidAmount: 'Ingrese un importe entre 0 y 100,000 con hasta dos decimales.',
    missingTracking: 'Ingrese el número de seguimiento.',
  },
  businessMenu: {
    reservationDaysInvalid: 'Ingrese un número de días entre 1 y 90.',
    orders: {
      visitPayment:
        'Entregue el producto al cliente. El importe se agregará a la cuenta de la cita.',
    },
  },
  signIn: {
    subtitle:
      'Ingrese el correo o teléfono de su invitación. Le enviaremos un código sin necesidad de contraseña.',
    badContact: 'Ingrese un correo o teléfono, p. ej., +48 600 100 200.',
    badCode: 'El código es incorrecto o ha vencido. Inténtelo de nuevo.',
  },
  salons: {
    ownLead:
      'Configúrelo en unos minutos con el nombre, la dirección, el país y la moneda. Agregue después los servicios, el equipo y los horarios.',
  },
  newSalon: {
    after:
      'Las reservas en línea seguirán desactivadas hasta que agregue las condiciones de reserva y la política de privacidad (Salón → Condiciones y datos de clientes).',
    badOrgName: 'Ingrese el nombre de la empresa.',
  },
  salonProfile: {
    addPhotos: 'Agregar fotos',
    addWork: 'Agregar ejemplo de trabajo',
  },
  setup: {
    steps: {
      services: 'Agregue un servicio con precio y duración',
      team: 'Agregue un especialista que lo realice',
      legal: 'Agregue las condiciones de reserva y la política de privacidad',
    },
  },
  day: {
    voucher: 'Tarjeta de regalo',
    tillInvalid: 'Ingrese un importe, p. ej., 150 o 150.50.',
    tillVouchersSold: 'Tarjetas de regalo vendidas en efectivo: {sum}',
    tillVisitsVouchers:
      'Citas pagadas con tarjetas de regalo: {sum}. Este dinero no está en caja porque el salón lo cobró al vender las tarjetas.',
    tillOther: 'Pagos sin efectivo, por verificar con el terminal y el banco:',
    tillNonCashChecked: 'Verificado con el terminal y el banco',
    tillNonCashCheckedDone: 'pagos sin efectivo verificados con el terminal',
    tillOtherVouchers: 'tarjetas de regalo: {n}',
  },
  week: {
    hint: 'Toque un día para ver sus citas.',
  },
  visit: {
    coupons: {
      problem: {
        EXPIRED: 'vencido',
      },
      error: {
        expired: 'El cupón ha vencido.',
      },
    },
    status: {
      expired: 'Vencida',
    },
    manual: 'Agregada por el salón',
    tipInvalid: 'Ingrese un importe, p. ej., 15 o 15.50.',
  },
  clients: {
    addShort: '+ Agregar',
    emptyHint: 'Agregue su primer cliente.',
    addTag: 'Agregar etiqueta',
    birthdayAdd: 'Agregar cumpleaños',
    birthdayInvalid: 'Ingrese el día y el mes, p. ej., 15 y 3, sin el año.',
    bonus: {
      problem: {
        points: 'Ingrese un número distinto de cero, p. ej., 5 o -2.',
      },
    },
    status: {
      expired: 'Vencida',
    },
  },
  blocks: {
    seriesSkipped: 'Bloqueos agregados: {count}. Fechas omitidas por tener citas: {dates}.',
  },
  notifications: {
    alerts: {
      productAdded: 'El cliente agregó un producto a la cita',
    },
  },
  analysis: {
    goal: {
      invalid: 'Ingrese un importe entre {min} y {max}.',
    },
  },
  schedule: {
    breakSave: 'Agregar descanso',
  },
  staffProfile: {
    noName: 'Ingrese el nombre del especialista.',
    add: '+ Agregar especialista',
    create: 'Agregar',
    created: 'Especialista agregado. Defina su horario para que los clientes vean horas libres.',
    photoAdd: '+ Agregar foto',
  },
  newVisit: {
    chooseOutside: 'Ingrese una hora fuera del horario laboral o elija un hueco libre arriba.',
    badTime: 'Ingrese una hora en intervalos de 5 minutos, p. ej., 14:35.',
    badName: 'Ingrese el nombre del cliente.',
    badPhone: 'Ingrese un teléfono, p. ej., 600 100 200.',
    pickClient: 'Elija un cliente o agregue uno nuevo.',
  },
  products: {
    priceInvalid: 'Ingrese un precio, p. ej., 45 o 30.50.',
    nameRequired: 'Ingrese un nombre de producto.',
    add: '+ Agregar producto',
    openUsedPicker: '+ Agregar productos',
    addSelected: 'Agregar ({n})',
    barcodeHint:
      'Ingrese el código del envase (p. ej., EAN) para localizar el producto en «Buscar». Cada código corresponde a un único producto del salón.',
    addSaleFor: 'Agregar producto · {name}',
  },
  reports: {
    badDate: 'Ingrese una fecha con el formato AAAA-MM-DD.',
    byDayHint:
      'Ingresos por citas pagadas y número de citas por día. El mejor día aparece en negrita. Toque un día para abrirlo en el calendario.',
    topClientsHint:
      'Hasta 10 clientes que más ingresos generaron en el periodo. Toque un cliente para abrir su ficha.',
    busyHours: 'Horas pico',
    margin: 'Margen: {amount} ({n} uds. con precio de compra: ventas {sales}, costo {cost})',
    marginNet:
      'Margen sin IVA: {amount} ({n} uds. con precio de compra: ventas {sales}, costo {cost})',
    deliveriesRow: '{n} uds. · costo {amount}',
    vouchersTitle: 'Tarjetas de regalo',
    vouchersSold: 'Tarjetas de regalo vendidas: {n} ({amount})',
    vouchersPaid: 'Pagado con tarjetas de regalo: {amount} (pagos: {n})',
    vouchersLeft: 'Saldo actual de tarjetas de regalo vigentes: {amount}',
    vouchersExpired: 'Saldo perdido en tarjetas de regalo vencidas: {amount} (tarjetas: {n})',
    vouchersHint:
      'Tarjetas de regalo vendidas en el periodo, salvo las anuladas, y pagos con tarjeta de regalo en ese periodo. El salón cobra al vender la tarjeta de regalo. Su uso no genera nuevos ingresos.',
    commissionsSetHint:
      'De 0 a 100, p. ej., 40 o 42.5. Deje el campo vacío si no hay comisión. Solo lo ven el propietario y los gerentes. Los especialistas con acceso a sus resultados solo ven su comisión.',
    commissionInvalid:
      'Ingrese un porcentaje entre 0 y 100 con un decimal como máximo (p. ej., 42.5).',
    tillClosesNonCash: 'pagos sin efectivo {sum} · verifique el terminal',
  },
  team: {
    products: 'Por productos',
    rates: 'servicios {services} · productos {products}',
    productExample: 'Productos por {price}: el especialista recibe',
    problem: {
      email: 'Ingrese un correo válido.',
      phone: 'Ingrese un teléfono válido, p. ej., +48 600 100 200.',
    },
  },
  clientCard: {
    add: '+ Agregar cliente',
    badName: 'Ingrese el nombre del cliente.',
    badPhone: 'Ingrese un teléfono, p. ej., 600 100 200.',
    addAnyway: 'Agregar de todos modos',
    created: 'Cliente agregado.',
  },
  rights: {
    noName: 'Ingrese el nombre de la categoría.',
    names: {
      createOwnAppointments: 'Agrega sus propias citas',
      sellVouchers: 'Puede vender tarjetas de regalo',
    },
  },
  salon: {
    addDrink: 'Agregar bebida',
    drinkNameError: 'Ingrese un nombre (1–30 caracteres).',
    postalCode: 'Código postal (ZIP)',
    badName: 'Ingrese el nombre del salón.',
    badAddress: 'Ingrese la calle y el número.',
    badCity: 'Ingrese la ciudad.',
    badPostalCode: 'Ingrese el código postal.',
    badPhone: 'Ingrese un teléfono, p. ej., 600 100 200.',
    badLead: 'Ingrese entre 0 y 10,080 minutos (una semana).',
    badHorizon: 'Ingrese entre 1 y 365 días.',
    badDeadline: 'Ingrese entre 0 y 10,080 minutos (una semana).',
    mapHint:
      'Opcional. En Google Maps, mantenga presionada la ubicación del salón. Copie aquí las coordenadas del cuadro de búsqueda (p. ej., 30.26720, -97.74310).',
    badCoordinates: 'Ingrese dos números separados por una coma, p. ej., 30.26720, -97.74310.',
    photoAdd: '+ Agregar foto',
    photoAdded: 'Foto agregada. Los clientes la ven en la página de reservas.',
    photosFull: 'El salón ya tiene 10 fotos. Elimine una para agregar otra.',
  },
  services: {
    none: 'Aún no hay servicios. Agregue el primero con «Agregar servicio».',
    hint: 'Use «Agregar servicio» o «Duplicar» para crear un servicio. La copia incluye todos los datos del original y puede modificar lo que necesite.',
    copyHint:
      'La copia conserva la descripción, categoría, color y especialistas con sus precios. Se crea al tocar «Guardar».',
    copied: 'Servicio agregado: {name}.',
    addCategory: 'Agregar categoría',
    categoryAdded:
      'Categoría agregada: {name}. Pase un servicio a esta categoría con «Cambiar» o «Duplicar».',
    addService: 'Agregar servicio',
    inUse:
      '«{name}» ya tiene citas, recompensas o cupones y no se puede eliminar. Para ocultarlo, toque «Cambiar» y desmarque «Disponible para reservar en línea».',
    photosAsk: 'Los clientes pueden agregar hasta 3 fotos de referencia',
    photosAskHint:
      'Al reservar, «Muestre lo que quiere» permite agregar fotos, por ejemplo, de un corte de pelo. El especialista las ve en la cita. Se eliminan 90 días después.',
    problem: {
      staffPrice: 'Precio de {name}: ingrese, p. ej., 90 o 90.50.',
      price: 'Ingrese un precio, p. ej., 90 o 90.50.',
    },
  },
  happyHours: {
    hint: 'Precios reducidos en días y horas concretos, p. ej., −20 % los martes de 10 a. m. a 1 p. m. para llenar horas de poca demanda. Los clientes ven «−20 %» junto a las horas libres.',
    add: '+ Agregar promoción',
    badLastMinuteHours: 'Ingrese entre 1 y 72 horas.',
    problem: {
      clock: 'Ingrese una hora como 10:00 en intervalos de 5 minutos.',
    },
  },
  loyalty: {
    editor: {
      newGroup: '+ Agregar grupo con otro porcentaje',
      add: 'Agregar',
    },
    numberRange: 'Ingrese un número entre {min} y {max}.',
    earnProblem: '{service}: ingrese un número entre 0 y 50 o deje el campo vacío.',
    rulesProblem: {
      pointsPerUnit: 'Cantidad de puntos: un número entre 0 y 100,000.',
      spendUnit: 'Ingrese un importe, p. ej., 50 o 50.50.',
      minSpend: 'Importe mínimo: p. ej., 0, 50 o 50.50.',
    },
    tierAdd: '+ Agregar nivel',
    tiersProblem: {
      name: 'Nivel {n}: ingrese un nombre (hasta 40 caracteres).',
    },
    bonusAdd: '+ Agregar regla',
    bonusProblem: {
      name: 'Regla {n}: ingrese un nombre (hasta 60 caracteres).',
    },
    noRewards: 'Aún no hay recompensas. Agregue la primera, p. ej., −25 % por 5 sellos.',
    noServices: 'Primero agregue un servicio en «Servicios».',
    added: 'Recompensa agregada.',
    problem: {
      name: 'Ingrese el nombre de la recompensa (hasta 80 caracteres).',
      cost: 'El precio debe ser un número entre 0 y 100,000.',
    },
  },
  settings: {
    changed: {
      newSalon: 'El nuevo salón aún no se ha agregado.',
    },
    rules: {
      badTime: 'Ingrese un número, 7 días como máximo.',
      badDays: 'Ingrese un número del 1 al 365.',
    },
    questions: {
      add: 'Agregar',
      addPhoto: 'Agregar foto',
    },
    languages: {
      add: 'Agregar idioma',
      nobody: 'Agregue primero un especialista en «Equipo».',
    },
    legal: {
      companyHint: 'Nombre, dirección, NIP. Se agregan a ambos textos',
      badName: 'Ingrese el nombre de la empresa.',
      badAddress: 'Ingrese la dirección de la empresa.',
      contact: 'Agregue también el teléfono o correo del salón en «Datos del salón».',
    },
  },
  guard: {
    problem: {
      lateMinutes: 'Cancelación tardía: de 1 a 10,080 minutos.',
    },
  },
  reviews: {
    settingsHint:
      'Solo tras una cita realizada, el cliente valora al especialista con 1 a 5 estrellas y puede agregar un comentario. Las opiniones aparecen sin nombres en la página de reservas. Pedimos una opinión por correo a quienes aceptaron recibir mensajes.',
  },
  history: {
    actions: {
      'location.created': 'Salón agregado',
      'service.created': 'Servicio agregado',
      'service_category.created': 'Categoría de servicios agregada',
      'staff_category.created': 'Grupo de permisos agregado',
      'staff.created': 'Especialista agregado',
      'staff.photo_set': 'Foto del especialista agregada',
      'staff.time_off_added': 'Ausencia agregada',
      'photo.added': 'Foto del salón agregada',
      'customer.created': 'Cliente agregado',
      'loyalty.reward.created': 'Recompensa agregada',
    },
  },
  messages: {
    range: 'Ingrese un número entero entre {min} y {max}.',
    badDays: 'Ingrese entre 7 y 365 días.',
  },
  shop: {
    hint: 'Productos que los clientes ven en la página del salón y recogen en una cita. Cambie los precios y las existencias en «Tienda». Agregue las fotos de las fichas en el panel web.',
    empty: 'Aún no hay productos. Agregue el primero abajo.',
    add: 'Agregar un producto',
    addInvalid:
      'Ingrese el nombre, el precio (p. ej., 45 o 45.50) y las existencias (puede dejar este campo vacío).',
  },
  vouchers: {
    checkSale:
      'Venta sin confirmar. Verifique el importe y el destinatario en la lista de tarjetas de regalo antes de repetir la venta.',
    open: 'Tarjetas de regalo',
    title: 'Tarjetas de regalo',
    hint: 'Venda una tarjeta de regalo en el salón y cóbrela como una cita. El cliente puede usarla en varios pagos hasta agotar el saldo.',
    checkTitle: 'Consultar tarjeta de regalo',
    code: 'Código de la tarjeta de regalo',
    check: 'Verificar',
    notFound: 'No hay ninguna tarjeta de regalo con este código en el salón.',
    statusExpired: 'Vencida',
    payAmount: 'Importe que se pagará con la tarjeta de regalo',
    pay: 'Pagar con tarjeta de regalo',
    paid: 'Se pagaron {amount} con la tarjeta de regalo. Quedan {left}.',
    wrongAmount: 'Ingrese un importe, p. ej., 120 o 49.50.',
    uses: 'Pagos con la tarjeta de regalo',
    noUses: 'Aún no se ha pagado nada con esta tarjeta de regalo.',
    newTitle: '+ Vender tarjeta de regalo',
    amount: 'Importe de la tarjeta de regalo',
    sell: 'Vender tarjeta de regalo',
    sold: 'Tarjeta de regalo vendida. Escriba este código en la tarjeta de regalo: {code}',
    listTitle: 'Tarjetas de regalo vendidas',
    empty: 'Aún no se han vendido tarjetas de regalo.',
    activeTotal: 'Saldo de tarjetas de regalo vigentes: {amount}',
    csv: 'Descargar tarjetas de regalo en CSV',
    usesCsv: 'Descargar pagos con tarjeta de regalo en CSV',
    share: 'Enviar tarjeta de regalo',
    shareTitle: 'Tarjeta de regalo · {salon}',
    shareCopied: 'Tarjeta de regalo copiada. Péguela en un mensaje.',
    shareFailed: 'No se pudo enviar la tarjeta de regalo.',
    paymentLabel: 'Cómo pagó el cliente la tarjeta de regalo',
    paymentHint:
      'Las tarjetas de regalo vendidas en efectivo se suman a la caja del día («Cerrar caja»). Opcional.',
    cancel: 'Anular tarjeta de regalo',
    cancelAsk: '¿Anular la tarjeta de regalo {code}? Ya no se podrá usar para pagar.',
    cancelled: 'Tarjeta de regalo {code} anulada.',
    wrongDate: 'Ingrese la fecha en formato AAAA-MM-DD, p. ej., 2026-12-31.',
    undoAsk: '¿Anular el pago de {amount}? El importe volverá a la tarjeta de regalo.',
    undone: 'Pago de {amount} anulado. Quedan {left} en la tarjeta de regalo.',
    visitOpen: '¿Paga con una tarjeta de regalo?',
    visitPaid: 'Pagado con tarjeta de regalo: {amount}',
    visitCovered: 'La tarjeta de regalo cubrió toda la cita.',
    errorBalance:
      'El saldo de la tarjeta de regalo es inferior. Ingrese un importe que no supere el saldo disponible.',
    errorExpired: 'Esta tarjeta de regalo ya no es válida.',
    errorCancelled: 'Esta tarjeta de regalo fue anulada.',
    errorVisitNotPayable:
      'Solo puede pagar con una tarjeta de regalo una cita reservada o finalizada. Se excluyen las canceladas y las inasistencias.',
    edit: 'Editar tarjeta de regalo',
    edited: 'Cambios de la tarjeta de regalo {code} guardados.',
  },
  offline: {
    hint: 'El teléfono y la computadora deben estar conectados a la misma red Wi-Fi.',
  },
};
