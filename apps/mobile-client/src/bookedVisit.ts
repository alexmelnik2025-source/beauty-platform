import {
  ApiError,
  type BookedVisit,
  type ClientApi,
  type ClientAppointment,
  type VisitProducts,
} from './api';

/**
 * The visit booked just now. The signed-in client uses their session; a client without one (or
 * whose session ends on this screen) uses the token of the booking, so the visit can still be
 * changed. A 401 is answered before anything is written, so the same call can go on by token.
 */
export function bookedVisitApi(api: ClientApi, manageToken: string, onSessionEnded: () => void) {
  const link = api.byManageToken(manageToken);
  const session = api.signedIn ? api.sessionId : null;
  // Never the session of another person who signed in meanwhile.
  const mySession = () => api.signedIn && api.sessionId === session;
  let reported = false;
  function reportSessionEnd() {
    // ClientApi clears the expired session and advances its version before rejecting.
    if (reported || session === null || api.signedIn || api.sessionId !== session + 1) return;
    reported = true;
    onSessionEnded();
  }

  function either<A extends unknown[], T>(
    mine: (...args: A) => Promise<T>,
    guest: (...args: A) => Promise<T>,
  ) {
    return async (...args: A): Promise<T> => {
      if (mySession()) {
        try {
          return await mine(...args);
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 401)) throw e;
          reportSessionEnd();
        }
      }
      return guest(...args);
    };
  }
  return {
    /** The server takes a promo code for a booked visit only from its signed-in client. */
    canUsePromo: mySession,
    async applyPromo(id: string, code: string): Promise<ClientAppointment> {
      if (!mySession()) throw new ApiError(401, 'Not signed in');
      try {
        return await api.applyPromo(id, code);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) reportSessionEnd();
        throw e;
      }
    },
    appointment: either<[string], BookedVisit>((id) => api.appointment(id), link.appointment),
    cancel: either<[string, string], BookedVisit>((id, key) => api.cancel(id, key), link.cancel),
    reschedule: either<[string, string, string], BookedVisit>(
      (id, start, key) => api.reschedule(id, start, key),
      link.reschedule,
    ),
    visitProducts: either<[string], VisitProducts>(
      (id) => api.visitProducts(id),
      link.visitProducts,
    ),
    reserveProduct: either<[string, string, number?], VisitProducts>(
      (id, productId, quantity) => api.reserveProduct(id, productId, quantity),
      link.reserveProduct,
    ),
    unreserveProduct: either<[string, string], VisitProducts>(
      (id, reservationId) => api.unreserveProduct(id, reservationId),
      link.unreserveProduct,
    ),
  };
}

type Priced = Pick<BookedVisit, 'service' | 'promoCode'> &
  Partial<Pick<BookedVisit, 'discountGrosze'>>;

/**
 * What the client pays for the service, after every discount of the visit. A server that does not
 * send the total to the token yet still sends the promo code's part.
 */
export function visitPrice({ service, promoCode, discountGrosze }: Priced): number {
  return service.priceGrosze - (discountGrosze ?? promoCode?.discountGrosze ?? 0);
}

/** What the client chose but the visit does not hold: product id → pieces. */
export function missingProducts(chosen: readonly string[], data: VisitProducts) {
  const missing = new Map<string, number>();
  for (const id of chosen) missing.set(id, (missing.get(id) ?? 0) + 1);
  for (const { productId, quantity, status } of data.reservations) {
    if (!productId || (status !== 'reserved' && status !== 'handed')) continue;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) continue;
    const left = (missing.get(productId) ?? 0) - quantity;
    if (left > 0) missing.set(productId, left);
    else missing.delete(productId);
  }
  return missing;
}
