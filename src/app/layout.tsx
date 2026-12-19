import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'PKM-PI Virtual Office', description: 'Digital headquarters for the PKM-PI team and its AI employees' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0f1220' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body className="min-h-screen font-sans antialiased">{children}</body>
    </html>
  );
}
