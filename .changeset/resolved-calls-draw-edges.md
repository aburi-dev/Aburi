---
"@aburi/core": minor
---

`resolveCallGraph` draws the edge of a call handed to it already resolved, at its caller's confidence, as `reconstructCallEdgesFromIR` does. It counted the call as resolved and drew none, so a Document written from the result failed its own integrity check. A call resolved to a Symbol outside the ones handed over keeps its answer and draws no edge. A scan hands over no such call.
