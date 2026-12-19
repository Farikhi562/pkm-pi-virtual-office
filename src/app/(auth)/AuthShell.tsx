import { Building2 } from 'lucide-react';
export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[radial-gradient(ellipse_at_top,#26305e,#0f1220_60%)] p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <div className="rounded-xl bg-brand-500/20 p-2 text-brand-400"><Building2 /></div>
          <div><div className="text-lg font-semibold">PKM-PI Virtual Office</div><div className="text-xs text-white/50">Digital headquarters · Universitas Gunadarma</div></div>
        </div>
        <div className="card p-6">
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="mb-5 mt-1 text-sm text-white/55">{subtitle}</p>
          {children}
        </div>
      </div>
    </main>
  );
}
