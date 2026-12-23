---
"@aburi/markdown-projection": patch
"@aburi/graph-view": patch
"@aburi/cli": patch
---

The effect surface of `workspace.md` counts, for each effect, the Symbols that perform it themselves, as the graph view does. It counted every entry of every Symbol's `effects`, propagated ones included, so one `fetch` reached through two services and two routes read as `5` where the graph view of the same scan said `1`, and an effect at the bottom of a deep call chain ranked above one performed in many places. A Symbol that performs an effect at several calls counts once, and `components` lists the Components of the Symbols counted. `@aburi/markdown-projection` exports `ownEffectIds`, which both views count with.
