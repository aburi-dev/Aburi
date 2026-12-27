---
layout: home
title: Semantic code review for pull requests

hero:
  name: Aburi
  text: See what a pull request did
  tagline: It reads a change the way a senior reviewer does, then writes the result as Markdown your CI can gate on.
  image:
    light: /brand/mark.svg
    dark: /brand/mark-dark.svg
    alt: Aburi
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: See it on real changes
      link: /showcase/
    - theme: alt
      text: What is Aburi?
      link: /guide/what-is-aburi
    - theme: alt
      text: GitHub
      link: https://github.com/aburi-dev/Aburi

features:
  - icon: 🔍
    title: A diff that survives refactoring
    details: Move a file, rename a variable, reformat a body, and Aburi still recognises the same code. Only the changes that alter behaviour reach the report.
  - icon: 🚦
    title: One flag makes it a CI gate
    details: Add --fail-on removed and your pipeline fails when a symbol disappears. The bundled GitHub Action posts the report as a pull request comment.
  - icon: 🧩
    title: Knows your framework
    details: First-party plugins recognise NestJS routes, Next.js App Router and Pages Router files, Express handlers, Fastify routes and hooks, Hono and Koa routes and middleware, tRPC procedures, React Router and Remix route modules, SvelteKit routes and hooks, Nuxt and Nitro server routes, Astro endpoints and actions, React components, FastAPI, Flask, Django, gin and axum routes, Prisma, Drizzle, Kysely, TypeORM and Mongoose queries, BullMQ jobs, and Redis commands, and leave pino, winston and OpenTelemetry calls out of the report. Install the ones your project uses.
  - icon: 🔁
    title: Deterministic, no LLM
    details: Static analysis with tree-sitter. The same commit always produces the same report, so a difference between two runs is a real difference.
---
