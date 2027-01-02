import type { Metadata } from 'next';
import { DecisionPage } from '@/components/complaints/DecisionPage';

export const metadata: Metadata = { title: 'VIBNI', robots: { index: false } };

/** N97: the link of the letter about a hidden photo or review. */
export default async function ContentDecisionPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <DecisionPage token={decodeURIComponent(token)} />;
}
