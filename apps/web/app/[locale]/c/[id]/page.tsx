import { ClientVisit } from '@/components/client/ClientVisit';
import { storeLinksFromEnv } from '@/lib/install-banner';

export default async function ClientVisitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ClientVisit id={id} stores={storeLinksFromEnv()} />;
}
