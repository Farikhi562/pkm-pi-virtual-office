'use client';
import { useState } from 'react';
import clsx from 'clsx';

/** Drag-and-drop area backed by a normal file input (works with forms and server actions; tap to choose on phones). */
export function Dropzone({ name = 'file', accept, multiple, hint }: { name?: string; accept?: string; multiple?: boolean; hint?: string }) {
  const [files, setFiles] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  return (
    <label className={clsx('relative flex min-h-[96px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center text-sm transition', over ? 'border-brand-400 bg-brand-500/10' : 'border-white/15 bg-white/[0.02] hover:border-white/30')}
      onDragOver={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>
      <input type="file" name={name} accept={accept} multiple={multiple} required className="absolute inset-0 cursor-pointer opacity-0" onChange={(e) => setFiles(Array.from(e.target.files ?? []).map((f) => `${f.name} (${Math.round(f.size / 1024)} kB)`))} />
      {files.length ? <span className="text-white/80">{files.join(', ')}</span> : <><span className="text-white/70">Drop file here or tap to choose</span>{hint && <span className="mt-1 text-xs text-white/40">{hint}</span>}</>}
    </label>
  );
}
