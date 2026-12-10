import type { Metadata } from 'next';
import './style.css';

export const metadata: Metadata = {
  title: 'PayShield | Payment Operations',
  description: 'Simulated payment operations and fraud monitoring'
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
