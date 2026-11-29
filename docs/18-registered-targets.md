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
- **A fresh page before every submission.** This application keeps state between submissions, so results describe a freshly loaded page.
- **No network submission.** It calculates in the page. The result is the output element's text once it stops changing. Requests other than the page and files under its path are blocked.
- The same limits, ledger, durable journal, target-attempt charges, selected repeats, independent holdout, manual comparison and export apply.
- **No source code generation** for this rule language yet.

## General rule language (version 2)
Inputs are those of the application's domain: whole numbers, choices and flags (at most 5 fields and 50,000 combinations). A model has charges (a fixed amount, or an amount per unit of a number input) and percentage adjustments, each with up to 4 conditions. Price = round half up of (sum of matching charges) × (10000 + sum of matching basis points) / 10000, in integers. A negative price is rejected, not clamped. Shapes: `contracts/quote-model.schema.json`, `quote-input.schema.json`, `quote-domain.schema.json`.

The language was designed as a general pricing grammar. Before designing it, a non-model probe of Package Calculator showed that a plain base-plus-per-unit formula could not express its behavior, so the grammar's need for conditions and percentages is informed by that probe. No threshold, rate or price from it is in prompts, code or tests.

## Limits of the evidence
Everything shown so far uses scripted model replies. **No real model has run against a registered application.** Whether the agents can reconstruct one is unproven until an approved paid run.
