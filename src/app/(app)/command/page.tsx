import { Terminal } from '@/components/Terminal';
import { PageHeader } from '@/components/ui';

export default function CommandPage() {
  return (
    <div className="flex h-[calc(100vh-108px)] flex-col p-4 md:h-screen md:p-6">
      <PageHeader title="Command Center" subtitle="Every command runs a real backend operation. Try /help, /intel risks, /evidence coverage, /agent ask product &quot;…&quot;." />
      <Terminal className="min-h-0 flex-1" />
    </div>
  );
}
