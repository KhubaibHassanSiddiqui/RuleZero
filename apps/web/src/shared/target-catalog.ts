// What anyone may know about a registered application: who made it, which inputs its form has and
// how its amounts are written. Nothing here says how it prices anything. How the server operates
// its page (selectors, output reading) is in the server registry, never in the browser bundle.
import { defineDomain, type QuoteDomain } from './contract/quote-model';

export interface TargetListing {
  readonly id: string;
  readonly name: string;
  readonly businessDomain: string;
  readonly description: string;
  readonly author: string;
  readonly sourceUrl: string;
  readonly license: string;
  readonly origin: string;
  readonly path: `/${string}/`;
  readonly domain: QuoteDomain;
  /** What each input is called, for people and agents. */
  readonly labels: Readonly<Record<string, string>>;
  readonly currency: string;
  /** Shown with every result. */
  readonly disclosures: readonly string[];
}

export const PACKAGE_CALCULATOR: TargetListing = {
  id: 'package-calculator',
  name: 'Package Calculator',
  businessDomain: 'Parcel shipping quotes',
  description: 'A small browser calculator that quotes a shipping price from weight, destination and delivery speed.',
  author: 'DevThompsxn',
  sourceUrl: 'https://github.com/DevThompsxn/package_shipping',
  license: 'MIT',
  origin: 'https://devthompsxn.github.io',
  path: '/package_shipping/',
  domain: defineDomain({
    fields: [
      { key: 'weight', kind: 'integer', min: 1, max: 50, step: 1 },
      { key: 'destination', kind: 'choice', values: ['lagos', 'ibadan', 'abeokuta'] },
      { key: 'express', kind: 'flag' },
    ],
  }),
  labels: { weight: 'Package weight (kg)', destination: 'Destination', express: 'Express delivery' },
  currency: 'NGN',
  disclosures: [
    'RuleZero loads a fresh page before every submission. Results describe a freshly loaded page, not repeated use of one page.',
    'The application was developed independently of RuleZero and is hosted by its author, who has not endorsed this use.',
    'Its input controls come from a fixed server list, so no Discovery agent is used: three AI agents work on it.',
  ],
};

export const TARGET_CATALOG: readonly TargetListing[] = Object.freeze([PACKAGE_CALCULATOR]);

export const listingUrl = (listing: TargetListing): string => `${listing.origin}${listing.path}`;

export const listingAt = (url: string): TargetListing | undefined =>
  TARGET_CATALOG.find((listing) => listingUrl(listing) === url);
