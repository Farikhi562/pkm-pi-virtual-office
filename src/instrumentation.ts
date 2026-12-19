export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (process.env.DISABLE_AGENT_WORKER === '1') return;
  const { freeOnlyPolicy } = await import('./lib/env');
  const pol = freeOnlyPolicy();
  if (!pol.ok) {
    console.error('[policy] Refusing to start AI agents:', pol.violations.join('; '));
    return;
  }
  const { startWorker } = await import('./lib/agents/orchestrator');
  await startWorker();
}
