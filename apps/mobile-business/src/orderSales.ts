import type { BusinessApi, VisitProductSales, VisitReservations } from './api';
import type { SalonChoice } from './screens/SalonsScreen';

function visitPath(salon: SalonChoice, appointmentId: string) {
  const [org, loc, visit] = [salon.orgId, salon.locationId, appointmentId].map(encodeURIComponent);
  return `/v1/organizations/${org}/locations/${loc}/appointments/${visit}`;
}

// Use the authenticated transport for the two owner-only choices. Omitting
// the choice keeps the recommendation, whereas null explicitly removes it.
export function reservationAction(
  api: BusinessApi,
  salon: SalonChoice,
  appointmentId: string,
  reservationId: string,
  action: 'hand-over' | 'cancel',
  saleStaffId?: string | null,
) {
  if (action === 'cancel' || saleStaffId === undefined || salon.role !== 'owner')
    return api.reservationAction(
      salon.orgId,
      salon.locationId,
      appointmentId,
      reservationId,
      action,
    );
  return api['authed']<VisitReservations>(
    'POST',
    `${visitPath(salon, appointmentId)}/reservations/${encodeURIComponent(reservationId)}/hand-over`,
    { saleStaffId },
  );
}

export function changeSaleStaff(
  api: BusinessApi,
  salon: SalonChoice,
  appointmentId: string,
  saleId: string,
  saleStaffId: string | null,
) {
  return api['authed']<VisitProductSales>(
    'PATCH',
    `${visitPath(salon, appointmentId)}/products/${encodeURIComponent(saleId)}`,
    { saleStaffId },
  );
}
