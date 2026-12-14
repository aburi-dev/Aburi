---
"@aburi/lang-typescript": minor
---

A binding initialised by an array literal that holds more than data, as `export const middleware = [requireUser, async ({ request }, next) => { … }]` does, now has the array as its body: its calls are the binding's, and each function written as an element is a further body of it, so a guard removed inside an inline middleware function is a `logic` change of the binding. An array of data alone keeps its value rule.
