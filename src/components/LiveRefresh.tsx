'use client';
import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

/** Refreshes server-rendered pages when data changes: SSE when available (local server), polling otherwise (serverless). */
export function LiveRefresh() {
  const router = useRouter();
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    let poll: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (poll) return;
      poll = setInterval(() => { if (document.visibilityState === 'visible') router.refresh(); }, 15000);
    };
    const es = new EventSource('/api/events');
    es.onmessage = (m) => {
      try {
        const e = JSON.parse(m.data);
        if (['data', 'approval', 'job', 'agent', 'exec'].includes(e.type)) {
          if (t.current) clearTimeout(t.current);
          t.current = setTimeout(() => router.refresh(), 800);
        }
      } catch {}
    };
    es.onerror = () => { if (es.readyState === EventSource.CLOSED) startPolling(); };
    return () => { es.close(); if (poll) clearInterval(poll); if (t.current) clearTimeout(t.current); };
  }, [router]);
  return null;
}
