import type { ReactNode } from 'react';
import { pageTitle } from '@/lib/page-title';

export const generateMetadata = pageTitle((t) => t.auth.registerTitle);

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
