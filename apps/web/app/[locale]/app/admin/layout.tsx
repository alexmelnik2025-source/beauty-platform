import type { ReactNode } from 'react';
import { PanelGate } from '@/components/admin/PanelGate';

export default function Layout({ children }: { children: ReactNode }) {
  return <PanelGate>{children}</PanelGate>;
}
