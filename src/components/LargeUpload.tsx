'use client';
import { useRef, useState } from 'react';
import { upload } from '@vercel/blob/client';
import clsx from 'clsx';

type Register = (input: { pathname: string; fileName: string; sha256: string; size: number; purpose: string; extra: Record<string, string> }) => Promise<{ ok: boolean; message: string }>;
const EXT: Record<string, string> = { jpeg: 'jpg' };

/**
 * Direct-to-storage upload: browser → private Vercel Blob (signed, short-lived token), with progress, cancel, automatic retry
 * and a SHA-256 checksum that the server re-checks before the file is accepted.
 */
export function LargeUpload({ purpose, register, accept, maxMb, extraFields, hint }: { purpose: 'knowledge' | 'excel'; register: Register; accept: string; maxMb: number; extraFields?: React.ReactNode; hint?: string }) {
  const [files, setFiles] = useState<File[]>([]);
  const [pct, setPct] = useState(0);
  const [state, setState] = useState<'idle' | 'hashing' | 'uploading' | 'checking' | 'done' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const abort = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    if (!files.length) return;
    const extra = Object.fromEntries(new FormData(form.current!).entries()) as Record<string, string>;
    const results: string[] = [];
    for (const f of files) {
      if (f.size > maxMb * 1024 * 1024) { setState('error'); setMsg(`${f.name}: larger than ${maxMb} MB.`); return; }
      const ext0 = (f.name.split('.').pop() ?? '').toLowerCase(); const ext = EXT[ext0] ?? ext0;
      setState('hashing'); setMsg(`Checking ${f.name}…`); setPct(0);
      const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
      let pathname = '';
      for (let attempt = 1; attempt <= 3; attempt++) {
        abort.current = new AbortController();
        pathname = `files/${crypto.randomUUID()}.${ext}`;
        setState('uploading'); setMsg(`Uploading ${f.name}${attempt > 1 ? ` (retry ${attempt - 1})` : ''}…`);
        try {
          await upload(pathname, f, { access: 'private', handleUploadUrl: '/api/upload', multipart: f.size > 8 * 1024 * 1024, abortSignal: abort.current.signal, onUploadProgress: (p) => setPct(Math.round(p.percentage)) });
          break;
        } catch (err: any) {
          if (abort.current.signal.aborted) { setState('idle'); setMsg('Upload cancelled.'); return; }
          if (attempt === 3 || /not allowed|refused|too large|exceeds/i.test(String(err?.message))) { setState('error'); setMsg(`${f.name}: ${err?.message ?? 'upload failed'}`); return; }
          await new Promise((r) => setTimeout(r, 1500 * attempt));
        }
      }
      setState('checking'); setMsg(`Verifying ${f.name} on the server…`);
      const r = await register({ pathname, fileName: f.name, sha256, size: f.size, purpose, extra });
      if (!r.ok) { setState('error'); setMsg(r.message); return; }
      results.push(r.message);
    }
    setState('done'); setMsg(results.join(' ')); setFiles([]); form.current?.reset();
  }

  const busy = state === 'hashing' || state === 'uploading' || state === 'checking';
  return (
    <form ref={form} onSubmit={run} className="space-y-2">
      <label className={clsx('relative flex min-h-[96px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center text-sm', busy ? 'border-brand-400 bg-brand-500/10' : 'border-white/15 bg-white/[0.02] hover:border-white/30')}>
        <input type="file" multiple accept={accept} disabled={busy} className="absolute inset-0 cursor-pointer opacity-0" onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); setState('idle'); setMsg(''); }} />
        {files.length ? <span className="text-white/80">{files.map((f) => `${f.name} (${(f.size / 1048576).toFixed(1)} MB)`).join(', ')}</span> : <><span className="text-white/70">Drop files here or tap to choose</span><span className="mt-1 text-xs text-white/40">{hint ?? `up to ${maxMb} MB each`}</span></>}
      </label>
      {extraFields}
      {busy && <div className="h-2 w-full overflow-hidden rounded-full bg-white/10"><div className="h-full bg-brand-500 transition-all" style={{ width: `${state === 'uploading' ? pct : state === 'checking' ? 100 : 5}%` }} /></div>}
      <div className="flex gap-2">
        <button className="btn" disabled={busy || !files.length}>{busy ? (state === 'uploading' ? `Uploading ${pct}%` : state === 'checking' ? 'Verifying…' : 'Preparing…') : 'Upload & process'}</button>
        {state === 'uploading' && <button type="button" className="btn-ghost" onClick={() => abort.current?.abort()}>Cancel</button>}
      </div>
      {msg && <p className={clsx('text-xs', state === 'error' ? 'text-rose-300' : state === 'done' ? 'text-emerald-300' : 'text-white/60')}>{msg}</p>}
    </form>
  );
}
