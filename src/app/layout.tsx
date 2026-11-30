import type { Metadata, Viewport } from 'next';
import './globals.css';
import './fins.css';

export const metadata: Metadata = {
  title: 'FINS · POSI',
  description: 'Finance Information System Yayasan Pendidikan POSI',
  icons: { icon: '/favicon.png' },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0e2a55' };

const skripMode = `(function(){try{var m=localStorage.getItem('fins.mode')||'auto',h=document.documentElement;
var g=m==='gelap'||(m==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches);h.setAttribute('data-mode',g?'gelap':'terang');}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" data-tema="posi" data-mode="terang" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: skripMode }} /></head>
      <body>{children}</body>
    </html>
  );
}
