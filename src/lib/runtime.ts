/** Serverless (Vercel) vs. long-running server (local / Docker). */
export const isServerless = () => !!process.env.VERCEL;

/** Public base URL: APP_URL, else the Vercel production domain, else localhost. */
export function appUrl() {
  const u = process.env.APP_URL?.trim();
  if (u) return u.replace(/\/$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return 'http://localhost:3000';
}

/** APP_SECRET (preferred) or AUTH_SECRET. */
export const appSecret = () => process.env.APP_SECRET || process.env.AUTH_SECRET || '';
