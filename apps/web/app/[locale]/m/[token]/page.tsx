import { ManageAppointment } from '@/components/booking/ManageAppointment';
import { storeLinksFromEnv } from '@/lib/install-banner';

export default async function ManagePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const { action, start } = await searchParams;
  return (
    <ManageAppointment
      token={token}
      stores={storeLinksFromEnv()}
      action={Array.isArray(action) ? action[0] : action}
      start={Array.isArray(start) ? start[0] : start}
    />
  );
}
