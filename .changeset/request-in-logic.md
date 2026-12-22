---
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/types": patch
---

A request sent to another endpoint, or with another method, is now a logic change. The `logic` fingerprint reads the `protocol`, `method` and `path` of the request each locally detected effect sends beside its target, as the IR holds them, and the diff compares an effect with them, so `fetch(url, { method: "POST" })` → `"DELETE"` or `` `/api/invoices/${id}` `` → `` `/api/archive/${id}` `` lists the `fetch` effect as `modified`, files the Symbol under Logic changes and trips `--fail-on logic-changed`, where before it was a syntax-only change with no effect delta. A URL the core records no request for, one naming a host outside the workspace or one the source does not spell, stays out of both. Neither reads `servedBy`, which the routes of other Symbols decide, and `effectsReordered` follows the same sequence, so two requests on one target that trade places are a reorder. `@aburi/core` exports `canonicalLocalEffect`, a locally detected effect as `logic` reads it, and its types `LogicEffect` and `LogicRequest`.

`diff.md` writes the endpoint beside an effect that sends a request, `network.http fetch → HTTP DELETE /api/invoices/*`, on its effect lines and its order lines. The `aburi explain` page names a protocol no producer wrote before as the IR holds it, where it printed `undefined`, and an effect whose request cannot be read writes no line in `diff.md`, as an effect missing its line does.

`@aburi/types` carries the regenerated descriptions of `EndpointRequest` and `SymbolDelta.effectsReordered`.

The `logic` fingerprint moves once for every Symbol whose effects carry a request, with no change to its source. An `aburi diff` against an IR an earlier version wrote reports them as changed; one that scans both sides with this version does not.
