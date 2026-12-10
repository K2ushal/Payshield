import Dashboard from './dashboard';

export const dynamic = 'force-dynamic';

export default function Home() {
  return <Dashboard previewEnabled={process.env.DEMO_PREVIEW === 'true'} />;
}
