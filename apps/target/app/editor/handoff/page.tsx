// "Custom Blind Challenge" (section 18A): RuleZero opens this page in a popup. The settings are
// typed here, on the LegacyMart origin, and sent only to LegacyMart. Only the finished link goes
// back to the opening window. The page does not exist unless one RuleZero origin is configured.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PRESETS } from '@/src/server/challenge/presets';
import { parseHandoffOrigin } from '@/src/server/env';
import { EditorForm } from '../editor-form';
import { SettingFields } from '../settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'LegacyMart blind challenge', robots: { index: false, follow: false } };

export default function HandoffPage() {
  const origin = parseHandoffOrigin(process.env);
  if (origin === null) notFound();
  return (
    <main>
      <h1>Set a blind challenge</h1>
      <p>
        You are on LegacyMart. Your settings are sealed here and are not sent to RuleZero: only the finished challenge
        link goes back.
      </p>
      <EditorForm
        presets={PRESETS.map((preset) => ({ label: preset.label, values: { ...preset.config } }))}
        handoffOrigin={origin}
      >
        <SettingFields />
      </EditorForm>
    </main>
  );
}
