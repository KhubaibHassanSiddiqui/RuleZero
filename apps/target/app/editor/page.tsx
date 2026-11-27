// Challenge creator's page. The RuleZero browser allowlist must never include it. Labels, bounds
// and preset values are rendered here on the server, so they exist only in this page's HTML.
import type { Metadata } from 'next';
import { CONFIG_BOUNDS, type ConfigField } from '@/src/server/challenge/config';
import { PRESETS } from '@/src/server/challenge/presets';
import { EditorForm } from './editor-form';

export const metadata: Metadata = { title: 'LegacyMart challenge editor', robots: { index: false, follow: false } };

type NumericField = keyof typeof CONFIG_BOUNDS;

/** Percent and dollar inputs both store hundredths: basis points and cents. */
const SCALE = 100;

function NumberSetting({
  name,
  label,
  unit,
  optional = false,
}: Readonly<{ name: NumericField & ConfigField; label: string; unit: 'percent' | 'dollars'; optional?: boolean }>) {
  const min = CONFIG_BOUNDS[name].min / SCALE;
  const max = CONFIG_BOUNDS[name].max / SCALE;
  return (
    <p className="field">
      <label htmlFor={name}>{label}</label>
      <input
        id={name}
        name={name}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        required={!optional}
        data-scale={SCALE}
        aria-describedby={`${name}-hint`}
      />
      <span id={`${name}-hint`} className="hint">
        Whole {unit} from {min} to {max}.{optional ? ' Leave empty for no cap.' : ''}
      </span>
    </p>
  );
}

export default function EditorPage() {
  return (
    <main>
      <h1>Challenge editor</h1>
      <p>
        Choose fictional pricing settings, then share only the generated challenge link. The settings are sealed inside
        the link and are not shown on the challenge page.
      </p>
      <EditorForm presets={PRESETS.map((preset) => ({ label: preset.label, values: { ...preset.config } }))}>
        <fieldset>
          <legend>Discounts</legend>
          <NumberSetting name="goldDiscountBps" label="Gold discount (%)" unit="percent" />
          <NumberSetting name="bulkThresholdCents" label="Bulk threshold (USD)" unit="dollars" />
          <NumberSetting name="bulkDiscountBps" label="Bulk discount (%)" unit="percent" />
          <NumberSetting name="weekendGoldBonusBps" label="Weekend Gold bonus (%)" unit="percent" />
          <NumberSetting name="discountCapBps" label="Discount cap (%)" unit="percent" optional />
        </fieldset>
        <fieldset>
          <legend>International orders</legend>
          <NumberSetting name="internationalSurchargeCents" label="International surcharge (USD)" unit="dollars" />
          <p className="check">
            <label>
              <input name="internationalExcludesDiscounts" type="checkbox" /> Exclude international orders from all
              discounts
            </label>
          </p>
        </fieldset>
      </EditorForm>
    </main>
  );
}
