import { APP_NAME } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';

export default function HomePage() {
  return (
    <div>
      <PageHeader title={APP_NAME} subtitle="Your characters" />
      <p className="card p-4">Characters will appear here.</p>
    </div>
  );
}
