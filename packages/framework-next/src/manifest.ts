import { type FrameworkManifest, PLUGIN_SCHEMA_URL } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }

export const NEXT_DERIVED_BY_PREFIX = "framework:next"

export const frameworkNextManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "framework-next",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [
      {
        id: "framework:next:page",
        baseKind: "function",
        description:
          "Next.js page component — the default export of app/**/page.{ts,tsx,js,jsx}, and of a file under pages/ outside pages/api.* and pages/api/ (a class component or a call's result too).",
      },
      {
        id: "framework:next:layout",
        baseKind: "function",
        description:
          "Next.js App Router layout component — the default export of app/**/layout.{ts,tsx,js,jsx}.",
      },
      {
        id: "framework:next:template",
        baseKind: "function",
        description:
          "Next.js App Router template — the default export of app/**/template.{ts,tsx,js,jsx}.",
      },
      {
        id: "framework:next:loading",
        baseKind: "function",
        description:
          "Next.js App Router loading UI — the default export of app/**/loading.{ts,tsx,js,jsx}.",
      },
      {
        id: "framework:next:error",
        baseKind: "function",
        description:
          "Next.js error UI — the default export of app/**/error.{ts,tsx,js,jsx}, and of pages/_error or pages/500.",
      },
      {
        id: "framework:next:not-found",
        baseKind: "function",
        description:
          "Next.js not-found UI — the default export of app/**/not-found.{ts,tsx,js,jsx}, and of pages/404.",
      },
      {
        id: "framework:next:route",
        baseKind: "function",
        description:
          "Next.js App Router route handler — what app/**/route.{ts,tsx,js,jsx} exports under an HTTP verb name (GET / POST / PUT / DELETE / PATCH / OPTIONS / HEAD). Its kind is const where the language plugin cannot see the value is a function (export const { GET, POST } = handlers).",
      },
      {
        id: "framework:next:middleware",
        baseKind: "function",
        description:
          "Next.js middleware — the middleware export, or the default export, of middleware.{ts,tsx,js,jsx}, and the proxy export, or the default export, of proxy.{ts,tsx,js,jsx} (Next.js 16), directly in the project directory or its src/, in a package that depends on next or a file that imports it; its kind is const where the value is a call's result.",
      },
      {
        id: "framework:next:server-action",
        baseKind: "function",
        description:
          'Next.js server action — an exported async function, or a const a call handed a function initialises, of a module whose first statement is "use server", at any path.',
      },
      {
        id: "framework:next:api-route",
        baseKind: "function",
        description:
          "Next.js Pages Router API route — the default export of pages/api.{ts,tsx,js,jsx} or of a file under pages/api/, which answers every HTTP method.",
      },
      {
        id: "framework:next:app",
        baseKind: "function",
        description:
          "Next.js custom App — the default export of pages/_app, which wraps every page (a class component or a call's result too).",
      },
      {
        id: "framework:next:document",
        baseKind: "function",
        description:
          "Next.js custom Document — the default export of pages/_document, which renders every page's html and body on the server (a class component or a call's result too).",
      },
      {
        id: "framework:next:data",
        baseKind: "function",
        description:
          "Next.js Pages Router data function — getServerSideProps, getStaticProps or getStaticPaths exported by a page, 404 or 500, or the getInitialProps of a component, static on a class or assigned to a function, in any file under pages/ but an API route; derivedBy names which.",
      },
      {
        id: "framework:next:config",
        baseKind: "const",
        description:
          "Next.js page or API route config — the config export of a Pages Router page or API route (runtime, API body parsing, maxDuration).",
      },
    ],
    extKindPrefixes: ["framework:next"],
    derivedByPrefixes: [NEXT_DERIVED_BY_PREFIX],
    // Matches the identifier `@aburi/core`'s Component autodetect uses for the `next` dependency.
    frameworks: ["nextjs"],
    // Each throws on every call. `forbidden` and `unauthorized` answer 403 and 401 only under
    // `experimental.authInterrupts`, and throw a plain error without it.
    exitCalls: [
      {
        module: "next/navigation",
        exports: ["redirect", "permanentRedirect", "notFound", "forbidden", "unauthorized"],
      },
    ],
  },
}
