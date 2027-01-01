import type { ReactNode } from 'react';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle((t) => t.waitlist.offerTitle);

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
