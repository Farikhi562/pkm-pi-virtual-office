'use client';
import { RotateCcw } from 'lucide-react';

export function OnboardingReplay({ className = 'btn-ghost' }: { className?: string }) {
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new Event('pkm:start-onboarding'))}>
      <RotateCcw size={14} /> Buka ulang onboarding
    </button>
  );
}
