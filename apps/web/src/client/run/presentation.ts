// How one run's inputs and amounts are written. LegacyMart's are dollars in cents; a registered
// application's are whole units of its own currency, in its own inputs. Which one a value belongs
// to is read from the input itself, so a table can never show one application's money as another's.
import { isPricingInput, type AnyInput } from '../../shared/contract/any-domain';
import { inputSchemaFor, type QuoteInput } from '../../shared/contract/quote-model';
import { TARGET_CATALOG, type TargetListing } from '../../shared/target-catalog';
import { formatCents } from '../format';

export const listingFor = (input: AnyInput): TargetListing | undefined =>
  isPricingInput(input)
    ? undefined
    : TARGET_CATALOG.find((listing) => inputSchemaFor(listing.domain).safeParse(input).success);

const group = (value: number): string => String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** An amount of one listed currency, in whole units. */
export const formatUnits = (value: number, currency: string): string =>
  Number.isSafeInteger(value) ? `${value < 0 ? '-' : ''}${currency} ${group(value)}` : 'invalid amount';

/** A price that belongs with this input. */
export function priceText(value: number, input: AnyInput): string {
  if (isPricingInput(input)) return formatCents(value);
  const listing = listingFor(input);
  return listing ? formatUnits(value, listing.currency) : String(value);
}

/** For a total or an average that has no input of its own: written like the amounts of `sample`. */
export const moneyLike =
  (sample: AnyInput | undefined) =>
  (value: number): string =>
    sample ? priceText(value, sample) : formatCents(value);

/** The same with its sign, except for zero. */
export const differenceText = (value: number, input: AnyInput): string => `${value > 0 ? '+' : ''}${priceText(value, input)}`;

export interface InputCell {
  readonly label: string;
  readonly text: string;
  readonly numeric: boolean;
}

/** One cell for each input, in the application's own order. */
export function inputCells(input: AnyInput): InputCell[] {
  if (isPricingInput(input)) {
    return [
      { label: 'Amount', text: formatCents(input.amountCents), numeric: true },
      { label: 'Membership', text: input.membership, numeric: false },
      { label: 'Region', text: input.region, numeric: false },
      { label: 'Weekend', text: input.weekend ? 'yes' : 'no', numeric: false },
    ];
  }
  const general: QuoteInput = input;
  const listing = listingFor(input);
  const keys = listing ? listing.domain.fields.map((field) => field.key) : Object.keys(general);
  return keys.map((key) => {
    const value = general[key];
    return {
      label: listing?.labels[key] ?? key,
      text: typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value ?? ''),
      numeric: typeof value === 'number',
    };
  });
}

/** One line, as in a timeline entry. */
export const inputLine = (input: AnyInput): string =>
  isPricingInput(input)
    ? `${formatCents(input.amountCents)} · ${input.membership} · ${input.region} · ${input.weekend ? 'weekend' : 'weekday'}`
    : inputCells(input)
        .map((cell) => `${cell.label} ${cell.text}`)
        .join(' · ');

/** How many combinations of non-number inputs an application has. */
export const combinationsOf = (listing: TargetListing): number =>
  listing.domain.fields.reduce(
    (total, field) => total * (field.kind === 'integer' ? 1 : field.kind === 'choice' ? field.values.length : 2),
    1,
  );

/** What the "amount" sort orders by: the first number among the inputs. */
export const sortAmount = (input: AnyInput): number =>
  isPricingInput(input)
    ? input.amountCents
    : (Object.values(input).find((value): value is number => typeof value === 'number') ?? 0);
