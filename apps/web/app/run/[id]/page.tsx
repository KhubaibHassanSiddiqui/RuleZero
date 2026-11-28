import type { Metadata } from 'next';
import { connection } from 'next/server';
import { NotAvailable, Workspace } from '@/src/client/ui/run/workspace';

export const metadata: Metadata = { title: 'RuleZero run', robots: { index: false, follow: false } };

/** The same shape the API accepts. Anything else is indistinguishable from a missing run. */
const RUN_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export default async function RunPage({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await connection();
  const { id } = await params;
  return RUN_ID.test(id) ? <Workspace runId={id} /> : <NotAvailable />;
}
