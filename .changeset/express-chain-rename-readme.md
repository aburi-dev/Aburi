---
"@aburi/framework-express": patch
---

The README no longer lists a method added after a `.route(path)` chain's last, or its last dropped, as a route `aburi diff` reports removed and added: the chain is one Symbol, paired on the routes it still serves.
