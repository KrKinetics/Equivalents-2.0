# KR KINETICS V2.7 RC3 — Save integrity (2026-12-04)

Preview branch only. RC2 is preserved; candidate coefficients are still not active. No schema changes, historical migration, publication, or production promotion. No real athlete data is included in code or tests.

The KR authenticated preview workspace captures an immutable copy on explicit Save. The existing authenticated legacy calculation API computes allocated meal totals and bank totals separately. Empty days/banks have mathematically zero totals without a network call. The prepared payload preserves all entered portions, presets, bank, day flags, hydration and notes; only derived totals, the matching meal fingerprint and explicit legacy-a metadata are refreshed. Unknown source models are refused. A valid difference between bank and meals is not a save blocker.

If data change during preparation, the save is refused before persistence. If changed while persistence is in flight, the saved snapshot—not the later draft—is marked clean. Duplicate saves and overlapping publication clicks are guarded. Load/import never saves automatically. Save is unavailable if loading failed. Cache-only changes are excluded from preview dirty comparison; numeric string/number equivalents compare equally. The server bridge snapshots meal inputs before requesting totals and discards responses that no longer match the current day.

Limitations: this is a client-side save gate using existing authenticated calculation and persistence paths, not a DB constraint or cross-tab optimistic concurrency mechanism. It does not modify Master Coach's embedded host path, reconcile historical PDFs, change the PDF export contract, or activate V2.7. Actual preview may share production storage; never use real athlete saves or publication for QA. Existing cache presentation fallbacks and other asynchronous UI actions need separate end-to-end review. Full authenticated browser and server-side persistence verification remain release gates.

Local unit tests: node --test tests/coach-nutrition-save-integrity.test.mjs
CI adds real legacy server parity and workspace/bridge wiring assertions.
