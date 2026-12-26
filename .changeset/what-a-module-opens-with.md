---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

Adding or removing `"use client"`, `"use server"` or `"use cache"` at the top of a module is reported. A directive is in no symbol, so a page that lost `"use client"`, and with it every hook and click handler, gave an empty report. The IR now lists the modules that open with a directive in `moduleDirectives`, `diff.json` names the ones whose directives changed, and the report shows them under **🧭 Module directives**, with a count on the Summary line. A module that was renamed is compared with the file it was, or with each of those merged into it, and one that is new or gone is left to the lists of its symbols.

`--fail-on api-changed` counts such a module, and names it under the line it prints: `app/page.tsx lost "use client"`.

A language plugin gives a file's directives as `ParseResult.directives`. Against an IR stored before this release the list is empty.
