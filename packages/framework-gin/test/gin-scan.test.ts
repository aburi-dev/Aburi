import { langGoPlugin } from "@aburi/lang-go"
import { type ScanExtras, scanWithoutWarnings } from "@aburi/test-harness"
import {
  classifiedIn as classifiedInFile,
  component,
  languageId,
  routesServed,
  symbolNamed,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { ginFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("gin-scan")

const lineup = { languages: [langGoPlugin], frameworks: [ginFrameworkPlugin] }

const go = (...lines: string[]) => `${lines.join("\n")}\n`

const GIN = 'import "github.com/gin-gonic/gin"'

async function scanOf(files: Record<string, string>, extras: ScanExtras = {}): Promise<IR> {
  await workspace.writeSource("go.mod", "module example.com/shop\n\ngo 1.24\n")
  for (const [path, source] of Object.entries(files)) await workspace.writeSource(path, source)
  return scanWithoutWarnings(workspace.root, lineup, {}, extras)
}

/** `lines` as the body of a function that makes an engine, beside the handlers it registers. */
const setup = (...lines: string[]) =>
  go(
    "package main",
    'import ("net/http"; "github.com/gin-gonic/gin")',
    'const API = "/api"',
    "func show(c *gin.Context) { c.Status(http.StatusOK) }",
    "func list(c *gin.Context) { c.Status(http.StatusOK) }",
    "func auth(c *gin.Context) { c.Next() }",
    "func guard(role string) gin.HandlerFunc { return func(c *gin.Context) { c.Next() } }",
    "func plain(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }",
    "func setup() *gin.Engine {",
    "\tr := gin.Default()",
    ...lines.map((line) => `\t${line}`),
    "\treturn r",
    "}",
  )

const classifiedIn = (ir: IR, path: string) => classifiedInFile(ir, path, "framework:gin:")

const middlewareOf = (ir: IR, name: string) => symbolNamed({ ir }, name).middleware

const written = (...frameworks: string[]): ScanExtras => ({
  components: [
    component({
      id: "shop",
      name: "shop",
      roots: ["."],
      languages: [languageId("go")],
      frameworks,
    }),
  ],
})

describe("scan — what gin calls", () => {
  it("classifies engines, handlers, middleware and what registers them", async () => {
    const ir = await scanOf({
      "main.go": go(
        "package main",
        'import g "github.com/gin-gonic/gin"',
        "var engine = g.New()",
        'var api = engine.Group("/api")',
        "var typed *g.Engine",
        "func show(c *g.Context) { c.Status(200) }",
        "func make() g.HandlerFunc { return func(c *g.Context) { c.Status(200) } }",
        "func auth(c *g.Context) { c.Next() }",
        "func guard() g.HandlerFunc { return func(ctx *g.Context) { ctx.Next() } }",
        "func timed(next g.HandlerFunc) g.HandlerFunc { return func(c *g.Context) { next(c) } }",
        "func helper(c *g.Context, id int) { c.Status(id) }",
        "func current(c *g.Context) string { return c.Param(`id`) }",
        'func register(rg *g.RouterGroup) { rg.GET("/x", show) }',
        "func pass(r *g.Engine) { register(&r.RouterGroup) }",
        "func build() *g.Engine { return g.Default() }",
        "func run(it iterator) { it.Next() }",
      ),
    })

    expect(classifiedIn(ir, "main.go")).toEqual([
      "api framework:gin:group high framework:gin:group:api",
      "auth framework:gin:middleware high framework:gin:middleware:gin.Context",
      "build framework:gin:factory high framework:gin:factory:makes:gin.Default",
      "engine framework:gin:engine high framework:gin:engine:engine",
      "guard framework:gin:middleware high framework:gin:middleware:gin.HandlerFunc",
      "make framework:gin:handler high framework:gin:handler:gin.HandlerFunc",
      "pass framework:gin:registrar high framework:gin:registrar:hands:register",
      "register framework:gin:registrar high framework:gin:registrar:rg.GET",
      "show framework:gin:handler high framework:gin:handler:gin.Context",
      "timed framework:gin:middleware high framework:gin:middleware:gin.HandlerFunc",
      "typed framework:gin:engine high framework:gin:engine:typed",
    ])
  })

  it("leaves alone a file whose types are another module's of the same names", async () => {
    const ir = await scanOf({
      "main.go": go(
        "package main",
        'import "example.com/shop/gin"',
        "func show(c *gin.Context) { c.Status(200) }",
        'func setup(r *gin.Engine) { r.GET("/x", show) }',
      ),
    })
    expect(classifiedIn(ir, "main.go")).toEqual([])
  })
})

describe("scan — the routes a function registers", () => {
  it.each<[string, string[], string[]]>([
    [
      "each by the method it is called",
      [
        'r.GET("/users/:id", show)',
        'r.Any("/any", show)',
        'r.Handle(http.MethodPut, "/users/:id", show)',
        'r.Match([]string{"GET", http.MethodPost}, "/both", list)',
        'r.Match(methods, "/some", list)',
      ],
      ["* /any show", "GET /both list", "POST /both list", "* /some list"].concat(
        "GET /users/{id} show",
        "PUT /users/{id} show",
      ),
    ],
    [
      "under the paths of the groups they are in",
      [
        'v1 := r.Group(API + "/v1")',
        'users := v1.Group("/users")',
        'users.GET("", list)',
        'users.GET("/:id", show)',
        'r.Group("/chained").GET("/x", show).POST("/x", list)',
      ],
      [
        "GET /api/v1/users list",
        "GET /api/v1/users/{id} show",
        "GET /chained/x show",
        "POST /chained/x list",
      ],
    ],
    [
      "by paths in the grammar routes share",
      [
        'r.GET("ping", show)',
        'r.GET("/files/*path", show)',
        'r.GET("/v1/users\\\\:batch", show)',
        'r.GET("/files/:name:raw", list)',
        'r.GET(prefix + "/x", show)',
      ],
      ["GET */x show", "GET /files/{path...} show", "GET /ping show", "GET /v1/users:batch show"],
    ],
    [
      "from the registering function where nothing names what answers",
      [
        'r.GET("/inline", auth, func(c *gin.Context) { c.Status(200) })',
        'r.Static("/assets", "./public")',
        'r.StaticFile("/favicon.ico", "./favicon.ico")',
      ],
      ["GET /assets/{filepath...} setup", "GET /favicon.ico setup", "GET /inline setup"],
    ],
    [
      "from the function a wrapper, a conversion or a local name stands for",
      [
        "held := show",
        'r.GET("/held", held)',
        'r.GET("/made", guard("admin"))',
        'r.GET("/plain", gin.WrapF(plain))',
        'r.GET("/wrapped", timed(list))',
      ],
      ["GET /held show", "GET /made guard", "GET /plain plain", "GET /wrapped list"],
    ],
    [
      "under the group a name was last given",
      [
        "var held *gin.RouterGroup",
        'held = r.Group("/v1")',
        'held.GET("/a", show)',
        'held = held.Group("/deep")',
        'held.GET("/b", show)',
        'left, right := r.Group("/l"), r.Group("/r")',
        "left, right = right, left",
        'left.GET("/c", show)',
        'right.GET("/d", show)',
        "held = others.Group()",
        'held.GET("/e", show)',
      ],
      ["GET */e show", "GET /l/d show", "GET /r/c show", "GET /v1/a show", "GET /v1/deep/b show"],
    ],
  ])("serves %s", async (_, lines, routes) => {
    const source = `${setup(...lines)}func timed(next gin.HandlerFunc) gin.HandlerFunc { return next }\n`
    expect(routesServed(await scanOf({ "main.go": source }))).toEqual(routes)
  })

  const HANDLERS = go(
    "package handlers",
    GIN,
    "type Base struct{}",
    "func (b *Base) Health(c *gin.Context) { c.Status(200) }",
    "type Users struct { Base }",
    "func NewUsers() *Users { return &Users{} }",
    "func (u *Users) List(c *gin.Context) { c.Status(200) }",
    "func (u *Users) Show() gin.HandlerFunc { return func(c *gin.Context) { c.Status(200) } }",
    "func (u *Users) Register(rg *gin.RouterGroup) {",
    '\trg.GET("", u.List)',
    '\trg.GET("/health", u.Health)',
    "}",
    "func Register(rg *gin.RouterGroup) {",
    "\tusers := &Users{}",
    '\trg.GET("/users/:id", users.Show())',
    "}",
    "func RegisterBoth(open, closed *gin.RouterGroup) {",
    '\topen.GET("/open", Ping)',
    '\tclosed.GET("/closed", Ping)',
    "}",
    "func Ping(c *gin.Context) { c.Status(200) }",
  )

  it("serves what a group is given once it is assigned over the one its function is handed", async () => {
    const ir = await scanOf({
      "main.go": go(
        "package main",
        GIN,
        "func show(c *gin.Context) { c.Status(200) }",
        "func auth(c *gin.Context) { c.Next() }",
        "func users(rg *gin.RouterGroup) {",
        '\trg = rg.Group("/users", auth)',
        '\trg.GET("/:id", show)',
        "}",
        "func main() {",
        "\tr := gin.New()",
        '\tusers(r.Group("/api"))',
        "}",
      ),
    })
    expect(routesServed(ir)).toEqual(["GET /api/users/{id} show"])
    expect(middlewareOf(ir, "users")).toEqual(['"get /users/{id}" auth'])
  })

  const main = (...lines: string[]) =>
    go(
      "package main",
      'import ("example.com/shop/handlers"; "github.com/gin-gonic/gin")',
      "func main() {",
      "\tr := gin.New()",
      ...lines.map((line) => `\t${line}`),
      "}",
    )

  it.each<[string, string[], string[]]>([
    [
      "a function another package declares",
      ['handlers.Register(r.Group("/api"))'],
      ["GET /api/users/{id} Users.Show"],
    ],
    [
      "a method of what a constructor gives, one its type embeds included",
      ["users := handlers.NewUsers()", 'users.Register(r.Group("/users"))'],
      ["GET /users Users.List", "GET /users/health Base.Health"],
    ],
    [
      "groups at one path",
      ['api := r.Group("/api")', 'handlers.RegisterBoth(api, api.Group("", mw))'],
      ["GET /api/closed Ping", "GET /api/open Ping"],
    ],
    [
      "groups at paths that differ, which it does not say apart",
      ['handlers.RegisterBoth(r.Group("/a"), r.Group("/b"))'],
      ["GET */closed Ping", "GET */open Ping"],
    ],
  ])("serves what is registered by %s", async (_, lines, routes) => {
    const ir = await scanOf({ "handlers/users.go": HANDLERS, "main.go": main(...lines) })
    expect(routesServed(ir).filter((route) => !route.startsWith("GET */"))).toEqual(
      routes.filter((route) => !route.startsWith("GET */")),
    )
    expect(routesServed(ir)).toEqual(expect.arrayContaining(routes))
  })

  it("serves what the methods of a server register on the engine it holds", async () => {
    const ir = await scanOf({
      "server.go": go(
        "package main",
        GIN,
        "type Server struct { router *gin.Engine; api *gin.RouterGroup }",
        "func (s *Server) routes() {",
        '\ts.router.GET("/health", s.health)',
        '\ts.api.GET("/items", s.items())',
        "}",
        "func (s *Server) health(c *gin.Context) { c.Status(200) }",
        "func (s *Server) items() gin.HandlerFunc { return func(c *gin.Context) { c.Status(200) } }",
      ),
    })
    expect(routesServed(ir)).toEqual(["GET */items Server.items", "GET /health Server.health"])
  })

  it("serves what is registered on a struct that embeds the engine or a group", async () => {
    const ir = await scanOf({
      "server.go": go(
        "package main",
        GIN,
        "type Server struct { *gin.Engine }",
        "type Admin struct { Server }",
        "type Area struct { *gin.RouterGroup }",
        "func (a *Area) POST(path string, handle gin.HandlerFunc) {}",
        "func (s *Server) show(c *gin.Context) { c.Status(200) }",
        "func (s *Server) routes() {",
        '\ts.GET("/embedded", s.show)',
        '\ts.Group("/deep").GET("/x", s.show)',
        "}",
        'func (a *Admin) routes() { a.GET("/admin", a.show) }',
        'func (a *Area) routes(s *Server) { a.GET("/area", s.show); a.POST("/own", s.show) }',
      ),
    })
    expect(routesServed(ir)).toEqual([
      "GET */area Server.show",
      "GET /admin Server.show",
      "GET /deep/x Server.show",
      "GET /embedded Server.show",
    ])
  })

  it("reaches what answers, what runs ahead and what registers through another package's variable", async () => {
    const ir = await scanOf({
      "ctl/users.go": go(
        "package ctl",
        GIN,
        "type User struct{}",
        "var Users = &User{}",
        "func (u *User) List(c *gin.Context) { c.Status(200) }",
        "func (u *User) Guard(c *gin.Context) { c.Next() }",
        'func (u *User) Register(rg *gin.RouterGroup) { rg.GET("/in", u.List) }',
      ),
      "main.go": go(
        "package main",
        'import ("example.com/shop/ctl"; "github.com/gin-gonic/gin")',
        "func main() {",
        "\tr := gin.New()",
        "\tr.Use(ctl.Users.Guard)",
        '\tr.GET("/users", ctl.Users.List)',
        '\tctl.Users.Register(r.Group("/reg"))',
        "}",
      ),
    })
    expect(routesServed(ir)).toEqual(["GET /reg/in User.List", "GET /users User.List"])
    expect(symbolNamed({ ir }, "main").calls).toContainEqual({
      target: "ctl.Users.Guard",
      line: 5,
      resolved: "go:ctl/users.go#User.Guard",
    })
  })

  it("registers on the engine a function of the file gives, and on a package's", async () => {
    const ir = await scanOf({
      "main.go": go(
        "package main",
        GIN,
        "var admin = gin.New()",
        "func build() *gin.Engine { return gin.New() }",
        "func configured() (*gin.Engine, error) { return gin.New(), nil }",
        "func show(c *gin.Context) { c.Status(200) }",
        "func main() {",
        "\tr := build()",
        '\tr.GET("/late", show)',
        "\tc, err := configured()",
        '\tc.GET("/configured", show)',
        '\tadmin.GET("/admin", show)',
        "}",
      ),
    })
    expect(routesServed(ir)).toEqual(["GET /admin show", "GET /configured show", "GET /late show"])
  })

  it("says no path of what an engine is given by a function handed a group beside it", async () => {
    const ir = await scanOf({
      "main.go": go(
        "package main",
        GIN,
        "func show(c *gin.Context) { c.Status(200) }",
        "func register(r *gin.Engine, api *gin.RouterGroup) {",
        '\tr.GET("/health", show)',
        '\tapi.GET("/items", show)',
        "}",
        "func main() {",
        "\tr := gin.New()",
        '\tregister(r, r.Group("/api"))',
        "}",
      ),
    })
    expect(routesServed(ir)).toEqual(["GET */health show", "GET */items show"])
  })
})

describe("scan — a router whose type another file says", () => {
  const files = (routes: string) => ({
    "server/server.go": go("package server", GIN, "type Server struct { router *gin.Engine }"),
    "server/routes.go": go(
      "package server",
      "func (s *Server) routes() {",
      "\ts.router.Use(s.audit)",
      '\tapi := s.router.Group("/api")',
      `\t${routes}`,
      "}",
    ),
    "server/handlers.go": go(
      "package server",
      GIN,
      "func (s *Server) items(c *gin.Context) { c.Status(200) }",
      "func (s *Server) audit(c *gin.Context) { c.Next() }",
    ),
  })
  const ROUTE = 'api.GET("/items", s.items)'

  it("is read off the calls made on it where gin is the Component's own", async () => {
    const ir = await scanOf(files(ROUTE), written("gin"))
    expect(routesServed(ir)).toEqual(["GET */api/items Server.items"])
    expect(classifiedIn(ir, "server/routes.go")).toEqual([
      "Server.routes framework:gin:registrar medium framework:gin:registrar:s.router.Use framework:gin:registrar:api.GET",
    ])
    expect(middlewareOf(ir, "Server.routes")).toEqual([
      '"use <computed>" s.audit',
      '"get <computed>"',
    ])
  })

  it.each<[string, string, ScanExtras]>([
    ["the Component's framework may be another", ROUTE, written("echo", "gin")],
    ["it names no framework", ROUTE, written()],
    ["what it is handed is no function", 'api.GET("/items", nil)', written("gin")],
    ["it says no path", "api.GET(url, s.items)", written("gin")],
  ])("is no router where %s", async (_, route, extras) => {
    const ir = await scanOf(files(route), extras)
    expect(classifiedIn(ir, "server/routes.go")).toEqual([])
  })

  it("is no router in a test, whose clients call the server by the same methods", async () => {
    const ir = await scanOf({
      "client_test.go": go(
        "package main",
        GIN,
        "func check(c *gin.Context) { c.Status(200) }",
        'func TestItems(t *T) { client.GET("/items", check) }',
      ),
    })
    expect(routesServed(ir)).toEqual([])
  })
})

describe("scan — what gin runs ahead of a route", () => {
  it("names what each route's groups were given by then, and what it is itself", async () => {
    const ir = await scanOf({
      "main.go": setup(
        "r.Use(gin.Logger(), auth)",
        'r.GET("/open", show)',
        'api := r.Group("/api", guard("user"))',
        'api.GET("/first", show)',
        'admin := api.Group("/admin")',
        "api.Use(auth)",
        'api.GET("/second", gin.BasicAuth(gin.Accounts{"a": "b"}), show)',
        'admin.DELETE("/:id", func(c *gin.Context) { c.Next() }, checks..., list)',
        'admin.GET("/wrapped", timed(show))',
        'admin.GET("/listed", auth, chain...)',
        "register(admin)",
      ),
      "timed.go": go("package main", GIN, "func register(rg *gin.RouterGroup) {}"),
    })

    expect(middlewareOf(ir, "setup")).toEqual([
      '"use /" gin.Logger()',
      '"use /" auth',
      '"get /open"',
      '"get /api/first" guard("user")',
      '"get /api/second" guard("user")',
      '"get /api/second" auth',
      '"get /api/second" gin.BasicAuth(…)',
      '"delete /api/admin/{id}" guard("user")',
      '"delete /api/admin/{id}" checks...',
      '"get /api/admin/wrapped" guard("user")',
      '"get /api/admin/wrapped" timed',
      '"get /api/admin/listed" guard("user")',
      '"get /api/admin/listed" auth',
      '"get /api/admin/listed" chain...',
      '"use /api/admin" guard("user")',
    ])
  })

  it("calls what is handed by name, a method of a value the function holds included", async () => {
    const ir = await scanOf({
      "auth/auth.go": go(
        "package auth",
        GIN,
        "type Guard struct{}",
        "func New() *Guard { return &Guard{} }",
        "func (g *Guard) Require(c *gin.Context) { c.Next() }",
      ),
      "main.go": go(
        "package main",
        'import ("example.com/shop/auth"; "github.com/gin-gonic/gin")',
        "func audit(c *gin.Context) { c.Next() }",
        "func main() {",
        "\tguard := auth.New()",
        "\tr := gin.New()",
        "\tr.Use(guard.Require, audit)",
        "}",
      ),
    })
    const { calls } = symbolNamed({ ir }, "main")
    expect(calls.filter(({ target }) => target === "guard.Require" || target === "audit")).toEqual([
      { target: "guard.Require", line: 7, resolved: "go:auth/auth.go#Guard.Require" },
      { target: "audit", line: 7, resolved: "go:main.go#audit" },
    ])
  })
})
