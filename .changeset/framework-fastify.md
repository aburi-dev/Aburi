---
"@aburi/framework-fastify": minor
"@aburi/lang-typescript": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

Add `@aburi/framework-fastify`. It classifies Fastify instances, routes (the shorthand methods and `route()`), hooks, plugin registrations with their prefixes, error and not-found handlers, and plugin functions. A plugin function is one written in place in a `register`, one wrapped by `fastify-plugin`, one typed `FastifyPluginAsync` / `FastifyPluginCallback`, or one that registers on its first parameter.

A route's middleware names the `onRequest`, `preParsing`, `preValidation` and `preHandler` hooks its context and its options add, in the order Fastify runs them. A plugin names each route it serves as `<method> <path> <name>`, under the full path a prefix written in the same file gives it. Each route calls the hooks and the handler Fastify runs for it, so their effects reach it.

`@aburi/lang-typescript` now reads a top-level `register`, `addHook`, `setErrorHandler` or `setNotFoundHandler` as a registration Symbol of its own, where it used to read it as a statement of `<module>`.

The impact walk now stops at a Fastify route, hook, plugin, error handler or not-found handler.

`aburi init` proposes the plugin for a workspace that depends on `fastify`.
