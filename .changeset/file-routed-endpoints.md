---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/framework-nitro": minor
"@aburi/framework-sveltekit": minor
---

Nitro (Nuxt) handlers and SvelteKit `+server` handlers declare the endpoints they serve: `server/api/invoices/[id].delete.ts` is `DELETE /api/invoices/{id}`, and `src/routes/api/orders/[id]/+server.ts` serves `/api/orders/{id}` for each method it exports. A request a client in the workspace sends is joined to the handler that answers it, in the dependencies and the Slice View, `aburi explain` lists the routes, and `aburi diff` reports a handler whose file moved to another path as an API change.

SvelteKit's `fallback` export and a Nitro file with no method suffix answer only the methods no other handler of the path is written for, so a `GET` is joined to the `GET` handler alone where there is one. A framework plugin declares such an endpoint with `fallback: true`, which the IR records on the route.

Compared with a stored IR, such requests report as dependencies added; no fingerprint moves.
