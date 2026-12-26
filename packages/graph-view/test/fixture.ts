import {
  added,
  call,
  changed,
  component,
  decorator,
  dependency,
  effect,
  makeDiff,
  makeIR,
  makeSymbol,
  removed,
  sliceOf,
} from "@aburi/test-support"
import type { DiffResult, IR, Symbol as IRSymbol } from "@aburi/types"
import {
  type GraphDocument,
  type GraphFile,
  graphDocumentOf,
  type ProjectGraphInput,
  projectGraph,
} from "../src/index"

export const CONTROLLER = "ts:apps/api/src/routes.ts#OrdersController.create"
export const SERVICE = "ts:apps/api/src/service.ts#OrderService.place"
export const INSERT = "ts:packages/db/src/repo.ts#Repo.insert"
export const HELPER = "ts:packages/db/src/repo.ts#Repo.helper"
export const SEED = "ts:scripts/seed.ts#seed"
export const LEGACY = "ts:apps/api/src/legacy.ts#oldHandler"

const QUERY = { id: "db.write", target: "orders", plugin: "@aburi/effects-prisma" } as const

/**
 * Two Components: `api`, whose route reaches a database write through its service, and `db`, whose
 * repository performs it; and a seed script no Component holds.
 */
export function workspaceIR(): IR {
  const insert = makeSymbol({
    id: INSERT,
    name: "insert",
    kind: "method",
    component: "db",
    source: {
      file: "packages/db/src/repo.ts",
      startLine: 28,
      endLine: 34,
      startColumn: null,
      endColumn: null,
    },
    effects: [effect({ ...QUERY, line: 30 })],
  })
  const helper = makeSymbol({
    id: HELPER,
    name: "helper",
    kind: "method",
    component: "db",
    dropped: true,
    dropReason: "empty body",
    source: {
      file: "packages/db/src/repo.ts",
      startLine: 40,
      endLine: 40,
      startColumn: null,
      endColumn: null,
    },
  })
  const service = makeSymbol({
    id: SERVICE,
    name: "place",
    kind: "method",
    component: "api",
    source: {
      file: "apps/api/src/service.ts",
      startLine: 10,
      endLine: 22,
      startColumn: null,
      endColumn: null,
    },
    calls: [
      call({ target: "this.repo.insert", line: 20, resolved: INSERT }),
      call({ target: "this.repo.insert", line: 21, resolved: INSERT }),
      call({ target: "log", line: 12 }),
    ],
    effects: [effect({ ...QUERY, propagated: true, derivedFrom: [INSERT] })],
  })
  const controller = makeSymbol({
    id: CONTROLLER,
    name: "create",
    kind: "method",
    component: "api",
    source: {
      file: "apps/api/src/routes.ts",
      startLine: 5,
      endLine: 9,
      startColumn: null,
      endColumn: null,
    },
    decorators: [decorator({ name: "Post", raw: "@Post('/orders')", boundary: true })],
    calls: [call({ target: "this.service.place", line: 7, resolved: SERVICE })],
    effects: [effect({ ...QUERY, propagated: true, derivedFrom: [SERVICE] })],
  })
  const seed = makeSymbol({
    id: SEED,
    name: "seed",
    source: {
      file: "scripts/seed.ts",
      startLine: 1,
      endLine: 5,
      startColumn: null,
      endColumn: null,
    },
    calls: [call({ target: "repo.insert", line: 3, resolved: INSERT })],
    effects: [effect({ ...QUERY, propagated: true, derivedFrom: [INSERT] })],
  })
  return makeIR({
    components: [
      component({ id: "api", name: "api", roots: ["apps/api"], frameworks: ["nestjs"] }),
      component({ id: "db", name: "db", roots: ["packages/db"] }),
    ],
    symbols: [controller, service, insert, helper, seed],
    dependencies: [
      dependency({ from: "api", to: "db", via: "import" }),
      dependency({ from: "db", to: "db", via: "import" }),
      dependency({ from: SEED, to: "db", via: "call" }),
    ],
  })
}

/** The workspace's IR as the head of a diff: the service's logic changed, the repository's insert is new and a handler is gone. */
export function workspaceDiff(head: IR): DiffResult {
  const byId = (id: string): IRSymbol => {
    const symbol = head.symbols.find((candidate) => candidate.id === id)
    if (symbol === undefined) throw new Error(`no ${id} in the fixture`)
    return symbol
  }
  const service = byId(SERVICE)
  const legacy = makeSymbol({
    id: LEGACY,
    name: "oldHandler",
    component: "api",
    source: {
      file: "apps/api/src/legacy.ts",
      startLine: 3,
      endLine: 8,
      startColumn: null,
      endColumn: null,
    },
    effects: [
      effect({
        id: "network.http",
        target: "GET /legacy",
        plugin: "@aburi/effects-fetch",
        line: 4,
      }),
    ],
  })
  return makeDiff({
    symbols: [
      changed(
        { ...service, fingerprint: { ...service.fingerprint, logic: "000000000old" } },
        { logicChanged: true },
        service,
      ),
      added(byId(INSERT)),
      removed(legacy),
    ],
    slices: [sliceOf(service, byId(INSERT))],
    summary: { ...makeDiff().summary, changed: 1, added: 1, removed: 1 },
  })
}

/** `count` Symbols in `file`, held by `component`. */
export function symbolsIn(file: string, count: number, component: string | null): IRSymbol[] {
  return Array.from({ length: count }, (_, at) =>
    makeSymbol({ id: `ts:${file}#f${at}`, name: `f${at}`, component }),
  )
}

/** The run every view the tests project names. */
export const RUN = "a-run"

export function filesOf(
  input: Pick<ProjectGraphInput, "ir" | "diff" | "changedSource">,
): Map<string, string> {
  return new Map(
    [...projectGraph({ ...input, writtenAt: null, run: RUN })].map(
      ({ path, contents }: GraphFile) => [path, contents],
    ),
  )
}

export function documentAt(files: ReadonlyMap<string, string>, path: string): GraphDocument {
  const contents = files.get(path)
  if (contents === undefined) throw new Error(`no ${path} in the view`)
  return graphDocumentOf(contents)
}
