---
"@aburi/cli": patch
---

A first-party language or effects plugin's name in `components[].frameworks`, such as `effects-prisma`, is reported with the advice to remove it whether or not that plugin is loaded. Only a framework plugin's name was recognized when the plugin was not loaded.
