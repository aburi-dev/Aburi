---
"@aburi/markdown-projection": minor
---

The report's **Entry points**, in an entry, the Overview and the annotations, are now written by the label the Slice View heads a Slice with: `POST /orders`, `page /orders/[id]`, `mutation createOrder`, `@Cron Jobs.sweep`. They were written by Symbol name, which for an Express registration is a made-up one (`app__post__$orders__d0`), so one report named one route two ways. An entry point with no such label keeps its Symbol's name, and two that read alike are told apart by file, and by line where they share the file.
