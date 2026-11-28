// The settings fields of both editor pages. Labels and bounds are rendered on the server only.
import { CONFIG_BOUNDS, type ConfigField } from '@/src/server/challenge/config';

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

export function SettingFields() {
  return (
    <>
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
    </>
  );
}
