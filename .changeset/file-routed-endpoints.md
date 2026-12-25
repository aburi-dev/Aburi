---
"@aburi/framework-nitro": minor
"@aburi/framework-sveltekit": minor
---

Nitro (Nuxt) handlers and SvelteKit `+server` handlers declare the endpoints they serve: `server/api/invoices/[id].delete.ts` is `DELETE /api/invoices/{id}`, and `src/routes/api/orders/[id]/+server.ts` serves `/api/orders/{id}` for each method it exports. A request a client in the workspace sends is joined to the handler that answers it, in the dependencies and the Slice View, `aburi explain` lists the routes, and `aburi diff` reports a handler whose file moved to another path as an API change.

Compared with a stored IR, such requests report as dependencies added; no fingerprint moves.
