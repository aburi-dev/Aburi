---
"@aburi/framework-next": minor
---

An App Router file is now one under the `app/` or `src/app/` directly in its Next.js project,
outside private `_folders`. The project is the directory of the file's nearest `package.json` at
or below its Component's root, so an app nested without a workspace, or below a root holding
several apps, is found; a Component rooted at or inside the App Router directory is routed from
the project it belongs to. An `app` directory anywhere else, such as a package named `app`
(`apps/app/components/loading.tsx`) or packages under a top-level `app/`, no longer makes a file a
page, loading UI or error boundary. `recognizeAppRouterFile` takes the project directory as a
second argument, and `nextProjectDirectory` finds it.

New extKinds: `framework:next:server-action`, for what a `"use server"` module exports at any
path, and `framework:next:middleware`, for the `middleware` (or Next.js 16 `proxy`) export or the
default export of `middleware.ts` / `proxy.ts` directly in the project or its `src/`, in a package
that depends on `next` or a file that imports it. `recognizeMiddlewareFile` is exported.
