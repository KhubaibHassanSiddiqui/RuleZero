# 16 | Experiment core: what is reusable, and onboarding a target

This describes the Phase 2 code. It is not a general web automation platform: it drives one kind of
thing, a stateless quote form on a target that RuleZero is authorized to use.

## Layers (`apps/web/src/server`)

| Part | Files | Scope |
|---|---|---|
| Evidence, budget, batch execution | `application/` | Any compatible target. Typed on the pricing input. |
| Browser port | `ports/browser.ts` | Any compatible target |
| UI snapshot, observation, failure codes | `domain/experiment/` | Snapshot and failures are generic; mapping slots name the four pricing inputs |
| Browser lifecycle, allowlist, page inspection, completion, adapter | `infrastructure/browser/` | Any compatible target. No target names, labels, selectors or paths |
| Rule model, evaluator, hash, scoring, unseen pool | `domain/pricing/` | This pricing domain only |
| Target catalog | `config/targets.ts` | One entry per target: allowlist and completion strategy only |

The Phase 0 spike (`spike.ts`, `policy.ts`) was separate and named `/spike` directly. It was removed in Phase 4.

## What is specific to the pricing domain

- The input: whole-dollar amount from 1 to 500, `standard`/`gold`, `domestic`/`international`, weekend.
- The four mapping slots, the control type each needs, and the exact select option values.
- RuleModelV1, its arithmetic, scoring and the 4,000-input pool.
- Output text: a two-decimal US dollar amount (`$12.00`, `USD 12.00` or `12.00 USD`).

## What a compatible target must offer

- One page at a fixed path holding an instance identifier, with no login, redirect, iframe, popup,
  worker, download or websocket.
- At most 5 visible inputs (number, single select, native checkbox), exactly 1 button and exactly
  1 output (`output`, `role=status` or `role=log`). Every control needs a unique accessible label,
  case-insensitively. Hidden controls are ignored; any other visible control type is refused.
- Select option values equal to the domain values above. Option text may differ.
- A calculation without side effects, sent as exactly one `fetch`/XHR `POST` per click.
- One of the two completion signals:
  - `state-and-sequence`: a state attribute and a success counter on the output (LegacyMart).
  - `appended-entry`: one new list item in the output per finished request; a failed one holds
    `role=alert` (the second test form).

## Onboarding another compatible app

1. Obtain authorization, and serve it from one exact HTTPS origin.
2. Add a `TargetProfile`: page path with `{token}`, token pattern, static prefix or `null`, the one
   submission path, and the completion configuration. No field meanings and no prepared mapping.
3. Bind its origin from server configuration. Callers supply only the instance URL, which
   `TargetRef.parse` validates; never accept an origin from a caller.
4. Prove it with tests like the ones for the second form: discovery, repeated identical results,
   failed and stale results, and blocking measured at the receiving server.

A target that needs another completion signal, another control type or other input fields needs code
and tests. Other input fields also need a new contract and rule language version.

The second form (`apps/web/tests/fakes/fake-form.ts`) exists only to catch coupling: its labels,
control order, option text, paths, attribute names and result presentation all differ from
LegacyMart.

## Network control and its limits

- Every request is matched against the instance's page, static prefix and one submission URL, from
  the main frame only. Forwarding never follows redirects; a 3xx is refused.
- Request routing alone is not complete. In local testing an `<a download>` click and a fetch from a
  shared worker reached the server past it. The adapter therefore adds a Content-Security-Policy to
  the one page document it allows: `sandbox allow-scripts allow-same-origin allow-forms;
  worker-src 'none'; frame-src 'none'; object-src 'none'`. With it, neither request arrived.
- The tests cover a fixed list of techniques. They cannot show that no other exists. WebRTC and
  WebTransport are not tested. This is not a sandbox: only owned synthetic targets belong in the
  catalog.
- The Phase 0 spike uses routing without this policy. It opens only the fixed owned `/spike` page.
- With local Windows Chromium and the serverless flags `--single-process --no-zygote`, the combined
  hostile test page crashed the browser, with and without the added policy. No forbidden request
  arrived and the attempt was recorded as `BROWSER_CLOSED`.
- The adapter forwards the page's own requests with `route.fetch`/`route.fulfill` (docs/03). It
  reads their status codes and the page document's headers, never a response body, and it never
  creates a request to the calculation API itself.
