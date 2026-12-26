---
"@aburi/markdown-projection": minor
"@aburi/lang-rust": minor
"@aburi/cli": minor
---

What a Rust type derives, and the attributes on it and on its fields, are part of its shape. A struct of fields is dropped as a data model, and its attributes with it, so a `#[derive(Clone)]` taken out, or a `#[serde(rename = "id")]` changed, was in no report, though the one breaks whoever clones the value and the other whoever reads the JSON. Each is now a member that `--fail-on shape-changed` counts: `- member     #[derive(Clone)]`, `+ member     #[serde(rename = "id")] pub id: u32`. A tuple struct's field is written with its visibility. Attributes only a tool reads (`doc`, lint levels, `clippy`, `rustfmt`, `rustdoc`) are left out.

The `shape` fingerprint of a Rust type with attributes moves once.
