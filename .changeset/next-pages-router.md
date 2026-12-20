---
"@aburi/framework-next": minor
"@aburi/markdown-projection": minor
---

`@aburi/framework-next` reads the Pages Router. Under `pages/` or `src/pages/` of a Next.js project, the default export of a page is `framework:next:page`, of `pages/api.*` or a file under `pages/api/` `framework:next:api-route`, of `_app` `framework:next:app`, of `_document` `framework:next:document`, of `_error` and `500` `framework:next:error`, and of `404` `framework:next:not-found`, whether it is a function, a class component or a call's result (`withRouter(Page)`, `NextAuth(options)`). `getServerSideProps`, `getStaticProps` and `getStaticPaths` a page, `404` or `500` exports, and the static `getInitialProps` of a class in any of them but an API route, are `framework:next:data`, with `framework:next:data:<name>` in `derivedBy`, and a page's or an API route's `config` export is `framework:next:config`. Each carries `framework:next:pages-router` beside its role. An API route declares `*` at the path its directories and name spell, so a request of any method to it is matched. Because `pages/` is a common name outside Next.js, a file there is read only where its package records `nextjs` or it imports `next`.

`@aburi/markdown-projection` counts the API route, the data functions, the custom App and the custom Document as entry points, and names a Slice after a Pages Router page (`page /invoices/[id]`), API route (`ALL /api/invoices/[id]`) or data function (`getServerSideProps /invoices/[id]`), leaving unnamed only `_app`, `_document` and `_error`, which no request reaches by a path of their own.
