import { callEdges, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { scanWithoutWarnings } from "./fixtures/go"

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
  "func New() *Store {",
  "\treturn &Store{}",
  "}",
  "",
  "func (s *Store) Save(v any) error {",
  "\treturn s.db.Exec(v)",
  "}",
)

const STORE_DB = pkg("store", "type DB struct{}")

const STORE_DB_EXEC = pkg("store", "func (d *DB) Exec(v any) error {", "\treturn check(v)", "}")

const STORE_FILES = {
  "store/store.go": STORE,
  "store/db.go": STORE_DB,
  "store/db_exec.go": STORE_DB_EXEC,
}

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
    const edges = await edgesFrom({ "go.mod": GO_MOD, ...STORE_FILES })

    expect(edges).toEqual(["go:store/store.go#Store.Save -> go:store/db_exec.go#DB.Exec"])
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

  it.each([
    ["a receiver of the type", "func run(r *Repo) {\n\tr.lock()\n}"],
    [
      "a struct that embeds the type",
      "type Admin struct{ *Repo }\n\nfunc run(a *Admin) {\n\ta.lock()\n}",
    ],
  ])("is ambiguous where two files declare one method, reached through %s", async (_, caller) => {
    const ir = await scanOf({
      "go.mod": GO_MOD,
      "app/repo.go": pkg("app", "type Repo struct{}"),
      "app/repo_unix.go": pkg("app", "func (r *Repo) lock() {", "\tcheck()", "}"),
      "app/repo_windows.go": pkg("app", "func (r *Repo) lock() {", "\tcheck()", "}"),
      "app/run.go": pkg("app", caller),
    })

    expect(callEdges(ir)).toEqual([])
    expect(ir.stats.callResolution?.unresolved.ambiguous).toBe(1)
  })

  it("reads an external test package apart from the package it tests", async () => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "store/db.go": pkg(
        "store",
        "func newDB() int {",
        "\treturn 1",
        "}",
        "",
        "func Open() {",
        "\tnewDB()",
        "}",
      ),
      "store/db_test.go": pkg(
        "store_test",
        'import "example.com/app/store"',
        "",
        "func newDB() int {",
        "\tstore.Open()",
        "\treturn 2",
        "}",
        "",
        "func helper() {",
        "\tnewDB()",
        "}",
      ),
    })

    expect(edges).toEqual([
      "go:store/db.go#Open -> go:store/db.go#newDB",
      "go:store/db_test.go#helper -> go:store/db_test.go#newDB",
      "go:store/db_test.go#newDB -> go:store/db.go#Open",
    ])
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
      ...STORE_FILES,
      "cmd/main.go": pkg("main", spec, "", "func main() {", `\t${name}.Open()`, "}"),
    })

    expect(edges).toContain("go:cmd/main.go#main -> go:store/store.go#Open")
  })

  it("resolves into the package at the module's root", async () => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "app.go": pkg("app", "func Run() {", "\tcheck()", "}"),
      "cmd/main.go": pkg(
        "main",
        'import "example.com/app"',
        "",
        "func main() {",
        "\tapp.Run()",
        "}",
      ),
    })

    expect(edges).toContain("go:cmd/main.go#main -> go:app.go#Run")
  })

  it("resolves into a module whose path carries a major version", async () => {
    const edges = await edgesFrom({
      "go.mod": "module example.com/app/v2\n\ngo 1.22\n",
      ...STORE_FILES,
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
    ["the result of a call in place", "func run() {\n\tstore.New().Save(1)\n}"],
    [
      "a field of the receiver",
      "type Service struct{ s *store.Store }\n\nfunc (v *Service) run() {\n\tv.s.Save(1)\n}",
    ],
  ])("resolves the method through %s", async (_label, caller) => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      ...STORE_FILES,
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

describe("a call that instantiates a generic function", () => {
  it.each([
    ["no argument", "New[int]()"],
    ["one", "New[int](1)"],
    ["several", "New[int](1, 2)"],
  ])("resolves with %s, and so does a method on its result", async (_, call) => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "list/list.go": pkg(
        "list",
        "type List[T any] struct{ items []T }",
        "",
        "func (l *List[T]) Push(x T) { l.items = append(l.items, x) }",
        "",
        "func New[T any](xs ...T) *List[T] { return &List[T]{items: xs} }",
      ),
      "app/main.go": pkg(
        "app",
        'import "example.com/app/list"',
        "",
        "func Run() {",
        `\tl := list.${call}`,
        "\tl.Push(3)",
        "}",
      ),
    })

    expect(edges).toEqual([
      "go:app/main.go#Run -> go:list/list.go#List.Push",
      "go:app/main.go#Run -> go:list/list.go#New",
    ])
  })
})

describe("a call that instantiates a generic method", () => {
  it.each([
    ["infers its type arguments", "l.Map(nil)"],
    ["writes them", "l.Map[string](nil)"],
    ["writes them of another package's type", "l.Map[list.Key](nil)"],
  ])("resolves where it %s", async (_, call) => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      "list/list.go": pkg(
        "list",
        "type List[T any] struct{ items []T }",
        "",
        "type Key string",
        "",
        "func (l *List[T]) Map[U any](f func(T) U) *List[U] {",
        "\tif f == nil {",
        "\t\treturn nil",
        "\t}",
        "\treturn &List[U]{}",
        "}",
      ),
      "app/main.go": pkg(
        "app",
        'import "example.com/app/list"',
        "",
        "func Run(l *list.List[int]) {",
        `\t${call}`,
        "}",
      ),
    })

    expect(edges).toEqual(["go:app/main.go#Run -> go:list/list.go#List.Map"])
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

describe("a function passed by name", () => {
  it.each([
    ["a function of the package", "each(helper)", "go:app/help.go#helper"],
    ["another package's function", "each(store.Open)", "go:store/store.go#Open"],
    ["a method of the receiver", "each(s.handle)", "go:app/main.go#Server.handle"],
    ["a method of a field", "each(s.st.Save)", "go:store/store.go#Store.Save"],
  ])("is a call to %s", async (_label, call, target) => {
    const edges = await edgesFrom({
      "go.mod": GO_MOD,
      ...STORE_FILES,
      "app/help.go": pkg("app", "func helper() {", "\tcheck()", "}"),
      "app/main.go": pkg(
        "app",
        'import "example.com/app/store"',
        "",
        "type Server struct{ st *store.Store }",
        "",
        "func (s *Server) handle() { check() }",
        "",
        `func (s *Server) Run() { ${call} }`,
      ),
    })

    expect(edges).toContain(`go:app/main.go#Server.Run -> ${target}`)
  })
})
