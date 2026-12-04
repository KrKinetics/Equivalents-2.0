# KR KINETICS — Nutrition V2.7 RC1 (2026-12-04)

## Scope

Isolated pure comparison engine, not a replacement for the production calculator. Source reference: guide V2.7 and R3/R4 candidate coefficients. Base: `6575e4ab2e46ebbf1be63a207cc0fb602e34a8ae`.

Coach rule: the macros of explicitly allocated meal portions supersede bank totals and automatic targets. Totals are estimates, not measured intake. No preset, bank or stale cached total may overwrite allocated meals. Existing plans remain `legacy-a`; the new preview identifier is deliberately rejected by the existing production model resolver. No publication, migration, database update, network call, endpoint or UI wiring is introduced.

The preview compares five candidate category profiles. Dairy and whey retain historical coefficients and remain explicitly provisional. Candidate coefficients are not independently approved. The 287-food register is not imported in RC1. No claim of clinical precision or compatibility with all V2.7 S/M/R items.

The conservative suggestion only increases **existing** fat cells by 0, 0.5, 1 or 1.5 portions; no new cells, deleted meals, or changes to other categories. Daily energy uses 4/4/9 after per-meal macro rounding. Tolerances are internal software comparison thresholds (+/-5 g per macro and +/-50 kcal). The solver minimizes macro/energy error within these tolerances, then amount changed, dispersion and count. If impossible, it reports failure, never forces a change. All suggestions need coach and nutrition review. The bank is diagnostic, not migrated. Blank or zero cells remain zero in the canonical preview (42-cell arrays pad to 49); unsupported legacy shapes or fractional increments fail explicitly. Inactive rest days remain inactive. A cached fingerprint and totals are checked against current cells; stale data requires review, not automatic repair.

## Tests

Pure tests (no dependencies, Node 22):

```sh
node --test tests/coach-nutrition-v27-preview.test.mjs
```

Full repository parity gate (requires the original repository paths):

```sh
node --test tests/coach-nutrition-v27-preview.test.mjs tests/coach-nutrition-v27-legacy-parity.test.mjs
```

Only synthetic fixtures are committed. No athlete identities, plans, private snapshots, tokens or logs are included.

## Next gate

Reconcile the two stale historical snapshots against the last actually delivered prescriptions. Finalize dairy/whey and independent nutritional validation; integrate a single versioned data register and read-only authenticated comparison UI; test both legacy and new pathways through saving and PDF generation, including partial allocations. No release or migration without explicit coach approval.
