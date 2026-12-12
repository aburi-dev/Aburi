---
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

Name each Slice in the Slice View after the entry point it holds or is reached from, read from what the framework plugins recorded: `POST /invoices/:id/refund` for an Express, NestJS or Next.js route, `page /invoices/[id]` for a Next.js page, `mutation refund` for a tRPC procedure, `@OnEvent invoice.paid` for a NestJS handler. A Slice reached from one through the head's call graph reads `Reached from …`; several read `2 entry points under /invoices` where their paths share a prefix, or the first and a count. A Slice with none keeps the `From …` heading naming the members its calls start from. The Slice ids and `slices[]` are unchanged.
