# Test fixtures — not runtime AI context
- `example-rule-model.json`: illustrative supported rule grammar with discounts, surcharge and cap.
- `rule-engine-cases.json`: expected deterministic outputs for that model. Test all rows and add negative/rounding cases.
- `hidden-challenges.json`: independent target presets for offline testing and evaluator editor. Copy to target-only server fixtures if needed; **never import in RuleZero web code, send to LiteLLM, or use as candidate seeds**. Choose live challenge parameters via editor to ensure blind testing. Fixture files are developer-visible and therefore not secrecy boundaries; the runtime isolation and random evaluator configuration provide the blind challenge.
