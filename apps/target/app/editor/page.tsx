// Challenge creator's page. The RuleZero browser allowlist must never include it. Labels, bounds
// and preset values are rendered here on the server, so they exist only in this page's HTML.
import type { Metadata } from 'next';
import { PRESETS } from '@/src/server/challenge/presets';
import { EditorForm } from './editor-form';
import { SettingFields } from './settings';

export const metadata: Metadata = { title: 'LegacyMart challenge editor', robots: { index: false, follow: false } };

export default function EditorPage() {
  return (
    <main>
      <h1>Challenge editor</h1>
      <p>
        Choose fictional pricing settings, then share only the generated challenge link. The settings are sealed inside
        the link and are not shown on the challenge page.
      </p>
      <EditorForm presets={PRESETS.map((preset) => ({ label: preset.label, values: { ...preset.config } }))}>
        <SettingFields />
      </EditorForm>
    </main>
  );
}
