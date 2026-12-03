'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { ManageAppointment } from '@/components/booking/ManageAppointment';

export default function ManagePage() {
  const { token } = useParams<{ token: string }>();
  const params = useSearchParams();
  return (
    <ManageAppointment token={token} action={params.get('action')} start={params.get('start')} />
  );
}
