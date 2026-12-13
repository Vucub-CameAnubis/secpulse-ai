import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SecPulse AI — Auditoría Defensiva de Seguridad con CoDi',
  description:
    'Analiza fragmentos de código fuente o cabeceras HTTP de forma pasiva con IA defensiva y microcobros instantáneos vía CoDi.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es">
      <body className="min-h-screen bg-[radial-gradient(ellipse_at_top,_rgba(16,185,129,0.08),_transparent_55%)]">
        {children}
      </body>
    </html>
  );
}
