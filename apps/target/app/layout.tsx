import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = { title: 'LegacyMart', description: 'Fictional synthetic pricing desk.' };

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {/* No navigation: a challenge page must not link to the editor. */}
        <p className="brand">LegacyMart pricing desk</p>
        {children}
      </body>
    </html>
  );
}
