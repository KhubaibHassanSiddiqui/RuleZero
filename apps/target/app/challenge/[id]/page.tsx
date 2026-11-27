import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { challengeAvailability } from '@/src/server/challenge/http';
import { QuoteForm } from './quote-form';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'LegacyMart quote', robots: { index: false, follow: false } };

export default async function ChallengePage({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;
  const availability = challengeAvailability(id, process.env);
  if (availability === 'missing') notFound();
  if (availability === 'not-ready') throw new Error('target not ready');

  // Only validated base64url text reaches this path. No challenge setting is passed to the client.
  return (
    <main>
      <h1>Quote desk</h1>
      <p>Fictional sandbox. No orders are placed and no payment is taken.</p>
      <QuoteForm calculatePath={`/api/challenges/${id}/calculate`} />
    </main>
  );
}
