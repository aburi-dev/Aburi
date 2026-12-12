import { useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { callEdges, scanWithoutWarnings } from "./fixtures/go"

const workspace = useScratchWorkspace("go-call-resolution")

const GO_MOD = "module example.com/app\n\ngo 1.22\n"

/** One file of package `name`, its lines joined. */
function pkg(name: string, ...lines: string[]): string {
  return `package ${name}\n\n${lines.join("\n")}\n`
}

const STORE = pkg(
  "store",
  "type Store struct{ db *DB }",
  "",
  "func Open() (*Store, error) {",
  "\treturn &Store{}, nil",
  "}",
  "",
  "func (s *Store) Save(v any) error {",
  "\treturn s.db.Exec(v)",
  "}",
)

const STORE_DB = pkg(
  "store",
  "type DB struct{}",
  "",
  "func (d *DB) Exec(v any) error {",
  "\treturn check(v)",
  "}",
)

async function scanOf(files: Record<string, string>): Promise<IR> {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  return scanWithoutWarnings(workspace.root)
}

async function edgesFrom(files: Record<string, string>): Promise<string[]> {
  return callEdges(await scanOf(files))
}

describe("a call within a package", () => {
  it("resolves a function another file of the package declares", async () => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "app/a.go": pkg("app", "func Run() {", "\thelper()", "}"),
      "app/b.go": pkg("app", "func helper() {", "\tcheck()", "}"),
    })

    expect(edges).toEqual(["go:app/a.go#Run -> go:app/b.go#helper"])
  })

  it("resolves a method declared in another file than its type", async () => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "store/store.go": STORE,
      "store/db.go": STORE_DB,
    })

    expect(edges).toEqual(["go:store/store.go#Store.Save -> go:store/db.go#DB.Exec"])
  })

  it("is ambiguous where two files declare one name, as build constraints choose one", async () => {
    const ir = await scanOf({
      "go.mod": GO_MOD,
      "app/main.go": pkg("app", "func Run() {", "\topen()", "}"),
      "app/open_linux.go": pkg("app", "func open() {", "\tcheck()", "}"),
      "app/open_windows.go": pkg("app", "func open() {", "\tcheck()", "}"),
    })

    expect(callEdges(ir)).toEqual([])
    expect(ir.stats.callResolution?.unresolved.ambiguous).toBe(1)
  })

  it("leaves a name the function binds itself unresolved", async () => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "app/a.go": pkg("app", "func Run(helper func()) {", "\thelper()", "}"),
      "app/b.go": pkg("app", "func helper() {", "\tcheck()", "}"),
    })

    expect(edges).toEqual([])
  })
})

describe("a call into another package of the module", () => {
  it.each([
    ['import "example.com/app/store"', "store"],
    ['import db "example.com/app/store"', "db"],
  ])("resolves through %s", async (spec, name) => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "store/store.go": STORE,
      "store/db.go": STORE_DB,
      "cmd/main.go": pkg("main", spec, "", "func main() {", `\t${name}.Open()`, "}"),
    })

    expect(edges).toContain("go:cmd/main.go#main -> go:store/store.go#Open")
  })

  it("resolves into a module whose path carries a major version", async () => {
    const edges = await edgesFrom({
      "go.mod": "module example.com/app/v2\n\ngo 1.22\n",
      "store/store.go": STORE,
      "store/db.go": STORE_DB,
      "main.go": pkg(
        "main",
        'import "example.com/app/v2/store"',
        "",
        "func main() {",
        "\tstore.Open()",
        "}",
      ),
    })

    expect(edges).toContain("go:main.go#main -> go:store/store.go#Open")
  })

  it("counts a call into the standard library or a module the workspace does not hold as external", async () => {
    const ir = await scanOf({
      "go.mod": GO_MOD,
      "main.go": pkg(
        "main",
        'import (\n\t"fmt"\n\t"github.com/acme/kit"\n)',
        "",
        "func main() {",
        '\tfmt.Println("a")',
        "\tkit.Run()",
        "}",
      ),
    })

    expect(callEdges(ir)).toEqual([])
    expect(ir.stats.callResolution?.unresolved.external).toBe(2)
  })
})

describe("a call on a value of a declared type", () => {
  it.each([
    ["a parameter", "func run(s *store.Store) {\n\ts.Save(1)\n}"],
    ["a constructed local", "func run() {\n\ts := &store.Store{}\n\ts.Save(1)\n}"],
    ["a declared local", "func run() {\n\tvar s store.Store\n\ts.Save(1)\n}"],
    ["the result of a call", "func run() {\n\ts, _ := store.Open()\n\ts.Save(1)\n}"],
    [
      "a field of the receiver",
      "type Service struct{ s *store.Store }\n\nfunc (v *Service) run() {\n\tv.s.Save(1)\n}",
    ],
  ])("resolves the method through %s", async (_label, caller) => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "store/store.go": STORE,
      "store/db.go": STORE_DB,
      "app/run.go": pkg("app", 'import "example.com/app/store"', "", caller),
    })

    const intoSave = edges.filter((edge) => edge.endsWith(" -> go:store/store.go#Store.Save"))

    expect(intoSave.filter((edge) => edge.startsWith("go:app/run.go#"))).toHaveLength(1)
  })

  it("resolves a method an embedded struct promotes", async () => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "app/user.go": pkg(
        "app",
        "type User struct{ name string }",
        "",
        "func (u *User) Save() {",
        "\tcheck()",
        "}",
      ),
      "app/admin.go": pkg(
        "app",
        "type Admin struct {",
        "\t*User",
        "\tlevel int",
        "}",
        "",
        "func promote(a *Admin) {",
        "\ta.Save()",
        "}",
      ),
    })

    expect(edges).toEqual(["go:app/admin.go#promote -> go:app/user.go#User.Save"])
  })

  it("resolves a method the embedding struct declares itself before the one it promotes", async () => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "app/user.go": pkg(
        "app",
        "type User struct{ name string }",
        "",
        "func (u *User) Save() {",
        "\tcheck()",
        "}",
      ),
      "app/admin.go": pkg(
        "app",
        "type Admin struct {",
        "\t*User",
        "}",
        "",
        "func promote(a *Admin) {",
        "\ta.Save()",
        "}",
      ),
      "app/admin_save.go": pkg("app", "func (a *Admin) Save() {", "\tcheck()", "}"),
    })

    expect(edges).toEqual(["go:app/admin.go#promote -> go:app/admin_save.go#Admin.Save"])
  })
})

describe("a call between the modules of a go.work workspace", () => {
  it("resolves into the module that declares the package", async () => {
    const edges = await edgesFrom({
      "go.work": "go 1.22\n\nuse (\n\t./core\n\t./api\n)\n",
      "core/go.mod": "module example.com/core\n\ngo 1.22\n",
      "core/models/make.go": pkg(
        "models",
        "func Make(name string) string {",
        "\treturn trim(name)",
        "}",
      ),
      "api/go.mod": "module example.com/api\n\ngo 1.22\n\nrequire example.com/core v0.0.0\n",
      "api/routes/create.go": pkg(
        "routes",
        'import "example.com/core/models"',
        "",
        "func Create() string {",
        '\treturn models.Make("a")',
        "}",
      ),
    })

    expect(edges).toEqual(["go:api/routes/create.go#Create -> go:core/models/make.go#Make"])
  })
})
