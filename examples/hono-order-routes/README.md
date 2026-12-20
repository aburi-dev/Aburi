# A Hono route loses its admin check in a refactor

An order API on Hono and Drizzle. The change turns `DELETE /api/orders/:id` from a hard delete into a
soft cancel through a new `cancelOrder` helper, and the `requireAdmin` middleware falls out of the route
on the way.

The diff reads as a tidy refactor; the report reads the route. It lists `requireAdmin` gone from the
middleware in front of the handler, the write moving from `db.delete` to `db.update` through
`cancelOrder`, and names the Slice after the path the route is served at: `DELETE /api/orders/{id}`,
composed from the app's `basePath("/api")`, the `route("/orders", ordersApp)` mount in another file and
the sub-app's own `/:id`.
