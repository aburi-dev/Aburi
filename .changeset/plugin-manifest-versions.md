---
"@aburi/plugin-registry": minor
"@aburi/effects-axios": patch
"@aburi/effects-bullmq": patch
"@aburi/effects-drizzle": patch
"@aburi/effects-fetch": patch
"@aburi/effects-kysely": patch
"@aburi/effects-mongoose": patch
"@aburi/effects-nest": patch
"@aburi/effects-otel": patch
"@aburi/effects-pino": patch
"@aburi/effects-prisma": patch
"@aburi/effects-redis": patch
"@aburi/effects-trpc": patch
"@aburi/effects-typeorm": patch
"@aburi/effects-winston": patch
"@aburi/framework-express": patch
"@aburi/framework-fastify": patch
"@aburi/framework-hono": patch
"@aburi/framework-nestjs": patch
"@aburi/framework-next": patch
"@aburi/framework-nitro": patch
"@aburi/framework-react": patch
"@aburi/framework-react-router": patch
"@aburi/framework-sveltekit": patch
"@aburi/framework-trpc": patch
"@aburi/lang-go": patch
"@aburi/lang-python": patch
"@aburi/lang-rust": patch
"@aburi/lang-typescript": patch
---

Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.

`defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
