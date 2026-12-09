---
"@aburi/lang-typescript": patch
---

Reading the members called down a chain no longer walks up the chain once for each of its calls: each call's answer is kept for the calls below it, so a long route chain (`new Hono().get(…).get(…)…`) is read in time proportional to its length again.
