import { drizzleEffectsPlugin } from "@aburi/effects-drizzle"
import { prismaEffectsPlugin } from "@aburi/effects-prisma"
import { astroFrameworkPlugin } from "@aburi/framework-astro"
import { axumFrameworkPlugin } from "@aburi/framework-axum"
import { djangoFrameworkPlugin } from "@aburi/framework-django"
import { expressFrameworkPlugin } from "@aburi/framework-express"
import { fastapiFrameworkPlugin } from "@aburi/framework-fastapi"
import { fastifyFrameworkPlugin } from "@aburi/framework-fastify"
import { flaskFrameworkPlugin } from "@aburi/framework-flask"
import { ginFrameworkPlugin } from "@aburi/framework-gin"
import { honoFrameworkPlugin } from "@aburi/framework-hono"
import { koaFrameworkPlugin } from "@aburi/framework-koa"
import { nextFrameworkPlugin } from "@aburi/framework-next"
import { svelteKitFrameworkPlugin } from "@aburi/framework-sveltekit"
import { trpcFrameworkPlugin } from "@aburi/framework-trpc"
import { langGoPlugin } from "@aburi/lang-go"
import { langPythonPlugin } from "@aburi/lang-python"
import { langRustPlugin } from "@aburi/lang-rust"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffIRs, scanWith } from "@aburi/test-harness"
import type { useScratchWorkspace } from "@aburi/test-support"
import {
  changeScope,
  evaluateFailOn,
  type FailOnScope,
  formatTriggered,
  parseFailOn,
} from "../../src"

const LINEUP = {
  languages: [langTypescriptPlugin, langPythonPlugin, langGoPlugin, langRustPlugin],
  // Express last: it reads any `app.get(path, handler)`, and a file here has no package.json to say
  // whose it is.
  frameworks: [
    fastifyFrameworkPlugin,
    honoFrameworkPlugin,
    trpcFrameworkPlugin,
    nextFrameworkPlugin,
    svelteKitFrameworkPlugin,
    fastapiFrameworkPlugin,
    flaskFrameworkPlugin,
    djangoFrameworkPlugin,
    ginFrameworkPlugin,
    axumFrameworkPlugin,
    koaFrameworkPlugin,
    astroFrameworkPlugin,
    expressFrameworkPlugin,
  ],
  effects: [prismaEffectsPlugin, drizzleEffectsPlugin],
}

const HANDLERS = [
  "export const list = (_req, res) => { res.json([]) }",
  "export const drop = (req, res) => { res.json(req.params.id) }",
  "export const requireUser = (req, res, next) => { if (!req.user) throw new Error('no'); next() }",
  "export const audit = (req, _res, next) => { console.log(req.url); next() }",
]

export type Files = Record<string, readonly string[]>

/** What the tripped gate says of an edit from `before` to `after`, or null where none trips. */
export async function saidOfEdit(
  workspace: ReturnType<typeof useScratchWorkspace>,
  failOn: string,
  before: Files,
  after: Files,
  scope?: FailOnScope,
): Promise<string[] | null> {
  const written = { "src/handlers.ts": HANDLERS }
  const scanOf = async (files: Files) => {
    for (const [file, lines] of Object.entries({ ...written, ...files })) {
      await workspace.writeSource(file, `${lines.join("\n")}\n`)
    }
    return (await scanWith(workspace.root, LINEUP)).ir
  }
  const emptied = Object.fromEntries(Object.keys(before).map((file) => [file, []]))
  const base = await scanOf(before)
  const head = await scanOf({ ...emptied, ...after })
  const documents = { base, head }
  const { firstTriggered } = evaluateFailOn(
    parseFailOn(failOn),
    diffIRs(base, head),
    scope === undefined ? undefined : changeScope(scope, documents),
    documents,
  )
  return firstTriggered === null ? null : formatTriggered(firstTriggered).split("\n").slice(1)
}
