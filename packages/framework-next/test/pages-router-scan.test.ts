import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { nextFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("pages-router-scan")

const NEXT_PACKAGE = JSON.stringify({ dependencies: { next: "^15", react: "^19" } })

async function writeFiles(files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, source] of Object.entries(files)) await workspace.writeSource(path, source)
}

const scanWorkspace = () =>
  scanWith(workspace.root, { languages: [langTypescriptPlugin], frameworks: [nextFrameworkPlugin] })

/** Each Symbol of `file` by name, with the extKind and the derivedBy entries the plugin added. */
function classified({ ir }: { readonly ir: IR }, file: string): Record<string, string | null> {
  return Object.fromEntries(
    ir.symbols
      .filter((symbol) => symbol.source.file === file)
      .map((symbol) => [
        symbol.name,
        symbol.extKind === null
          ? null
          : [
              symbol.extKind,
              ...symbol.derivedBy.filter((entry) => entry.startsWith("framework:next")),
            ].join(" "),
      ]),
  )
}

describe("scan — Pages Router pages", () => {
  it("classifies a page's default export and its data functions, and not a helper beside them", async () => {
    const file = "pages/invoices/[id].tsx"
    await writeFiles({
      "package.json": NEXT_PACKAGE,
      [file]: [
        "import type { GetServerSideProps } from 'next'",
        "import { db } from '../../lib/db'",
        "export function formatTotal(total: number) { return total.toFixed(2) }",
        "export default function Invoice({ invoice }) { return <main>{invoice.id}</main> }",
        "export const getServerSideProps: GetServerSideProps = async ({ params }) => {",
        "  return { props: { invoice: await db.invoice.find(params.id) } }",
        "}",
        "async function paths() { return { paths: [], fallback: 'blocking' } }",
        "export { paths as getStaticPaths }",
        "export const config = { runtime: 'nodejs' }",
        "",
      ].join("\n"),
    })

    expect(classified(await scanWorkspace(), file)).toEqual({
      formatTotal: null,
      Invoice: "framework:next:page framework:next:page framework:next:pages-router",
      getServerSideProps:
        "framework:next:data framework:next:data:getServerSideProps framework:next:pages-router",
      paths: "framework:next:data framework:next:data:getStaticPaths framework:next:pages-router",
      config: "framework:next:config framework:next:config framework:next:pages-router",
    })
  })

  it.each([
    [
      "by a keyword",
      "export default class Legacy extends React.Component { render() { return null } }",
    ],
    ["by its name", "function Legacy() { return null }\nexport default Legacy"],
    ["by an export clause", "const Legacy = () => null\nexport { Legacy as default }"],
    ["as a call handed it", "export default withAuth(function Legacy() { return null })"],
    [
      "as a call handed its name",
      "import { withRouter } from 'next/router'\nfunction Legacy() { return null }\nexport default withRouter(Legacy)",
    ],
  ])("classifies a page exported %s", async (_label, source) => {
    await writeFiles({ "package.json": NEXT_PACKAGE, "src/pages/legacy.tsx": `${source}\n` })

    const extKinds = Object.values(classified(await scanWorkspace(), "src/pages/legacy.tsx"))

    expect(extKinds.filter((each) => each?.startsWith("framework:next:page "))).toHaveLength(1)
  })

  it("classifies Next.js's own files directly in pages/, and a static getInitialProps", async () => {
    await writeFiles({
      "package.json": NEXT_PACKAGE,
      "pages/_app.tsx":
        "export default function App({ Component, pageProps }) { return <Component {...pageProps} /> }\n",
      "pages/_document.tsx": [
        "import Document, { Html } from 'next/document'",
        "export default class MyDocument extends Document {",
        "  static async getInitialProps(ctx) { return Document.getInitialProps(ctx) }",
        "  render() { return <Html /> }",
        "}",
        "",
      ].join("\n"),
      "pages/_error.tsx": "export default function Oops() { return null }\n",
      "pages/404.tsx":
        "export default function Missing() { return null }\nexport async function getStaticProps() { return { props: {} } }\n",
      "pages/500.tsx": "export default function Broken() { return null }\n",
    })

    const result = await scanWorkspace()

    expect(classified(result, "pages/_app.tsx")).toEqual({
      App: "framework:next:app framework:next:app framework:next:pages-router",
    })
    expect(classified(result, "pages/_document.tsx")).toEqual({
      MyDocument: "framework:next:document framework:next:document framework:next:pages-router",
      "MyDocument::getInitialProps":
        "framework:next:data framework:next:data:getInitialProps framework:next:pages-router",
      "MyDocument.render": null,
    })
    expect(classified(result, "pages/_error.tsx")).toEqual({
      Oops: "framework:next:error framework:next:error framework:next:pages-router",
    })
    expect(classified(result, "pages/404.tsx")).toEqual({
      Missing: "framework:next:not-found framework:next:not-found framework:next:pages-router",
      getStaticProps:
        "framework:next:data framework:next:data:getStaticProps framework:next:pages-router",
    })
    expect(classified(result, "pages/500.tsx")).toEqual({
      Broken: "framework:next:error framework:next:error framework:next:pages-router",
    })
  })

  it("classifies the getInitialProps a function component is assigned, and no object's own", async () => {
    await writeFiles({
      "package.json": NEXT_PACKAGE,
      "pages/news.tsx": [
        "export default function News({ items }) { return <List items={items} /> }",
        "News.getInitialProps = async (ctx) => ({ items: await load(ctx.query) })",
        "const stub = { getInitialProps() { return load({}) } }",
        "const helpers = {}",
        "helpers.getInitialProps = async (ctx) => load(ctx.query)",
        "",
      ].join("\n"),
    })

    expect(classified(await scanWorkspace(), "pages/news.tsx")).toEqual({
      News: "framework:next:page framework:next:page framework:next:pages-router",
      "News.getInitialProps":
        "framework:next:data framework:next:data:getInitialProps framework:next:pages-router",
      stub: null,
      "stub.getInitialProps": null,
      helpers: null,
      "helpers.getInitialProps": null,
    })
  })

  it("classifies a custom App a call is handed by its name, and its getInitialProps", async () => {
    await writeFiles({
      "package.json": NEXT_PACKAGE,
      "pages/_app.tsx": [
        "import { appWithTranslation } from 'next-i18next'",
        "function MyApp({ Component, pageProps }) { return <Component {...pageProps} /> }",
        "MyApp.getInitialProps = async (appContext) => App.getInitialProps(appContext)",
        "export default appWithTranslation(MyApp)",
        "",
      ].join("\n"),
    })

    expect(classified(await scanWorkspace(), "pages/_app.tsx")).toEqual({
      MyApp: null,
      "MyApp.getInitialProps":
        "framework:next:data framework:next:data:getInitialProps framework:next:pages-router",
      "<default>": "framework:next:app framework:next:app framework:next:pages-router",
    })
  })

  it.each([
    ["pages/_app.tsx", "getServerSideProps"],
    ["pages/_error.tsx", "getServerSideProps"],
    ["pages/_error.tsx", "getStaticProps"],
    ["lib/data.ts", "getStaticProps"],
  ])(
    "leaves the name of a data function alone in %s, where Next.js never calls %s",
    async (file, name) => {
      await writeFiles({
        "package.json": NEXT_PACKAGE,
        [file]: [
          "export default function Shell() { return null }",
          `export async function ${name}() { return { props: {} } }`,
          "",
        ].join("\n"),
      })

      expect(symbolById(await scanWorkspace(), `ts:${file}#${name}`).extKind).toBeNull()
    },
  )
})

describe("scan — Pages Router API routes", () => {
  it("classifies the default export of a file under pages/api, serving every method at its path", async () => {
    const file = "pages/api/invoices/[id].ts"
    await writeFiles({
      "package.json": NEXT_PACKAGE,
      [file]: [
        "import type { NextApiRequest, NextApiResponse } from 'next'",
        "export const config = { api: { bodyParser: false } }",
        "export function parseId(req: NextApiRequest) { return String(req.query.id) }",
        "export default async function handler(req: NextApiRequest, res: NextApiResponse) {",
        "  res.json({ id: parseId(req) })",
        "}",
        "",
      ].join("\n"),
      "pages/api.ts": "export default function health(req, res) { res.end() }\n",
      "pages/api/auth/[...nextauth].ts":
        "import NextAuth from 'next-auth'\nexport default NextAuth({ providers: [] })\n",
    })

    const result = await scanWorkspace()

    expect(classified(result, file)).toEqual({
      config: "framework:next:config framework:next:config framework:next:pages-router",
      parseId: null,
      handler: "framework:next:api-route framework:next:api-route framework:next:pages-router",
    })
    expect(symbolById(result, `ts:${file}#handler`).routes).toEqual([
      { protocol: "http", method: "*", path: "/api/invoices/{id}" },
    ])
    expect(symbolById(result, "ts:pages/api.ts#health")).toMatchObject({
      extKind: "framework:next:api-route",
      routes: [{ protocol: "http", method: "*", path: "/api" }],
    })
    expect(symbolById(result, "ts:pages/api/auth/[...nextauth].ts#<default>")).toMatchObject({
      extKind: "framework:next:api-route",
      routes: [{ protocol: "http", method: "*", path: "/api/auth/{nextauth}/{...}" }],
    })
  })
})

describe("scan — which pages/ directory is Next.js's", () => {
  it.each<[string, Record<string, string>, string, string | null]>([
    [
      "an app's pages/ beside its app/",
      {
        "apps/web/package.json": NEXT_PACKAGE,
        "apps/web/app/page.tsx": "export default function Home() { return null }\n",
        "apps/web/pages/legacy.tsx": "export default function Legacy() { return null }\n",
      },
      "ts:apps/web/pages/legacy.tsx#Legacy",
      "framework:next:page",
    ],
    [
      "a file importing next under no package.json that records it",
      {
        "pages/about.tsx":
          "import Link from 'next/link'\nexport default function About() { return <Link href='/' /> }\n",
      },
      "ts:pages/about.tsx#About",
      "framework:next:page",
    ],
    [
      "the pages/ of a Vite app",
      {
        "package.json": JSON.stringify({ dependencies: { vite: "^7", react: "^19" } }),
        "src/pages/Home.tsx": "export default function Home() { return null }\n",
      },
      "ts:src/pages/Home.tsx#Home",
      null,
    ],
    [
      "the pages/ of a package that depends on no framework",
      {
        "packages/docs/package.json": "{}",
        "packages/docs/pages/index.ts": "export default function render() { return '' }\n",
      },
      "ts:packages/docs/pages/index.ts#render",
      null,
    ],
    [
      "the pages/ of a directory whose package.json only sets the module format",
      {
        "package.json": NEXT_PACKAGE,
        "app/page.tsx": "export default function Home() { return null }\n",
        "server/package.json": JSON.stringify({ type: "commonjs" }),
        "server/pages/api/x.ts": "export default function handler() { return go() }\n",
      },
      "ts:server/pages/api/x.ts#handler",
      null,
    ],
  ])("reads %s", async (_label, files, id, extKind) => {
    await writeFiles(files)

    expect(symbolById(await scanWorkspace(), id).extKind).toBe(extKind)
  })
})
