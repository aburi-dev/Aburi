---
"@aburi/cli": minor
---

`aburi init` writes `effects-fetch`, and `--with-suggestions` names it, for a workspace on Next.js, Nuxt, Nitro, SvelteKit, Remix or React Router's framework mode. Their server code requests other services through the runtime's `fetch`, which no manifest declares, so such a workspace got no `network.http` and no hint why.
