---
"@aburi/lang-rust": minor
---

A Rust function, constant or static that shares its name with a type or a module is read whichever of the two is written first. Rust keeps the two in namespaces of their own, but they are one Symbol here, and the first written led it: `struct Point { x: f64 }` before `fn Point(x: f64) -> Point` made the Symbol a data class, dropped as a pure DTO with the function's rules and calls. The value now leads, and the Symbol also carries the attributes of both, the traits the type implements and the type's shape, so a changed field still reads as a change to the data model.

Compared with a stored IR, such a Symbol reports as changed or added once.
