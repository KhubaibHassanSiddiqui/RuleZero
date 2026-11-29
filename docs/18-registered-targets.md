# 18 | Registered applications and the general rule language

RuleZero works on LegacyMart (its own synthetic app) and on a **fixed list** of independently developed applications. It does not work with arbitrary websites, and adding one needs code review, tests and possibly new rule features.

## Registered applications
| Application | Author | Licence | Hosted by |
|---|---|---|---|
| Package Calculator (parcel shipping quotes) | DevThompsxn, [source](https://github.com/DevThompsxn/package_shipping) | MIT | its author |

Authorization basis (owner decision): MIT-licensed applications that calculate entirely in the browser. The licence covers the software; it does not expressly permit automated use of the author's hosted page, and the author has not endorsed this use.

A listing (`src/shared/target-catalog.ts`) holds identity, attribution, the input domain, labels, currency and disclosures. The server adds how to operate the page (`src/server/config/registered-targets.ts`): control selectors, the button, the output element and how to read an amount from it. Neither holds a formula, rate, threshold, example or expected result. A test fails if agent or run-loop code names a registered application or its values.

## How a run differs from a LegacyMart run
- **No Discovery agent.** The controls come from the registry, and the browser confirms that the form still matches. Three agents work: Experiment, Hypothesis and Adversarial.
- **A fresh page before every submission.** This application keeps state between submissions, so results describe a freshly loaded page. Checked again on 2026-11-30 (a few browser submissions, no model call): without a reload, submitting the same input again gave a higher price each time, an earlier submission also raised the price of a different one, and a reload restored the first price. Part of an earlier calculation seems to carry over, which is likely a bug in the application; its cause was not examined and no price is recorded here. The site says so beside the application and in every result.
- **No network submission.** It calculates in the page. The result is the output element's text once it stops changing. Requests other than the page and files under its path are blocked.
- The same limits, ledger, durable journal, target-attempt charges, selected repeats, independent holdout, manual comparison and export apply.
- **Source code generation** in C#, TypeScript, Python and Java (below).

## General rule language (version 2)
Inputs are those of the application's domain: whole numbers, choices and flags (at most 5 fields and 50,000 combinations). A model has charges (a fixed amount, or an amount per unit of a number input) and percentage adjustments, each with up to 4 conditions. Price = round half up of (sum of matching charges) × (10000 + sum of matching basis points) / 10000, in integers. A negative price is rejected, not clamped. Shapes: `contracts/quote-model.schema.json`, `quote-input.schema.json`, `quote-domain.schema.json`.

The language was designed as a general pricing grammar. Before designing it, a non-model probe of Package Calculator showed that a plain base-plus-per-unit formula could not express its behavior, so the grammar's need for conditions and percentages is informed by that probe. No threshold, rate or price from it is in prompts, code or tests.

## Generated source code
The same four languages and download as for LegacyMart, produced in the browser by ordinary code from the frozen model and the listing's input domain, after the model's hash is confirmed. No AI call. One function takes the application's inputs by their field names and returns the price in minor units. Sums and the multiplication use arbitrary-size integers, as the reference does. A negative sum or factor and a price above the limit raise an error, never a clamped price. Only checked numbers, checked field names and checked choice values reach a file; a field name that is a keyword in one of the languages is refused. Parity (`pnpm test:parity`): 63 synthetic models over 3 synthetic domains, every valid input, all four languages; this tests the generator, not a particular file.

## Limits of the evidence
A real model has run against Package Calculator twice: a local run that was interrupted (24 of 24 valid unseen inputs exact), and one completed run on the deployment, before source generation existed for it (30 of 30). Agreement on sampled inputs does not prove that a model equals the application. IMPLEMENTATION_STATUS.md holds the records.
