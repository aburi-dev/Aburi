import { langRustPlugin } from "@aburi/lang-rust"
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
import { axumFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("axum-scan")

const lineup = { languages: [langRustPlugin], frameworks: [axumFrameworkPlugin] }

const rust = (...lines: string[]) => `${lines.join("\n")}\n`

async function scanOf(files: Record<string, string>, extras: ScanExtras = {}): Promise<IR> {
  await workspace.writeSource("Cargo.toml", '[package]\nname = "shop"\nversion = "0.1.0"\n')
  for (const [path, source] of Object.entries(files)) await workspace.writeSource(path, source)
  return scanWithoutWarnings(workspace.root, lineup, {}, extras)
}

const HANDLERS = [
  "async fn show() -> String { fetch().await }",
  "async fn list() -> String { fetch().await }",
  "async fn auth(req: Request, next: Next) -> Response { next.run(req).await }",
  "async fn log(req: Request, next: Next) -> Response { next.run(req).await }",
]

/** `lines` as the body of a function that is called by none, beside the handlers it registers. */
const main = (...lines: string[]) =>
  rust(
    "use axum::{extract::Request, middleware::{self, Next}, response::Response, Router};",
    "use axum::routing::{any, delete, get, get_service, on, post, MethodFilter, MethodRouter};",
    'const API: &str = "/api";',
    ...HANDLERS,
    "fn main() {",
    ...lines.map((line) => `    ${line}`),
    "}",
  )

const classifiedIn = (ir: IR, path: string) =>
  classifiedInFile(ir, path, "framework:axum:").filter((line) => line.includes(" framework:"))

const middlewareOf = (ir: IR, name: string) => symbolNamed({ ir }, name).middleware

const usesAxum: ScanExtras = {
  components: [
    component({
      id: "shop",
      name: "shop",
      roots: ["."],
      languages: [languageId("rs")],
      frameworks: ["axum"],
    }),
  ],
}

describe("scan — what a request runs through", () => {
  it("classifies handlers, middleware, extractors and what registers them", async () => {
    const ir = await scanOf({
      "src/main.rs": rust(
        "use axum::{extract::{FromRequestParts, Path, Request, State}, middleware::Next};",
        "use axum::{response::{IntoResponse, Response}, routing::{get, MethodRouter}, Json, Router};",
        "struct User(i64);",
        "impl FromRequestParts<App> for User {",
        "    async fn from_request_parts(p: &mut Parts, _: &App) -> Result<Self, Response> { read(p) }",
        "    async fn other(p: &mut Parts) -> Result<Self, Response> { read(p) }",
        "}",
        "async fn show(Path(id): Path<i64>) -> String { find(id).await }",
        "async fn page() -> Result<impl IntoResponse, Error> { render().await }",
        "async fn me(user: User) { greet(user).await }",
        "async fn plain() -> String { find(1).await }",
        "async fn unrouted() -> String { find(1).await }",
        "#[axum::debug_handler]",
        "async fn checked() -> String { find(1).await }",
        "async fn auth(req: Request, next: Next) -> Response { next.run(req).await }",
        "async fn stamp(res: Response) -> Response { mark(res) }",
        "async fn helper(State(app): &State<App>) -> Json<i64> { app.count().await }",
        "async fn save(out: impl Write) -> Json<i64> { out.write().await }",
        "fn blocking() -> Json<i64> { Json(count()) }",
        'fn routes() -> Router { Router::new().route("/plain", get(plain)) }',
        "fn answers() -> MethodRouter { get(show) }",
        "fn wrap(app: Router) -> Router { app.layer(Trace::new()) }",
        "async fn run(app: Router) { spawn(app).await }",
      ),
    })

    expect(classifiedIn(ir, "src/main.rs")).toEqual([
      "User.from_request_parts framework:axum:extractor high framework:axum:extractor:FromRequestParts",
      "answers framework:axum:registrar high framework:axum:registrar:MethodRouter",
      "auth framework:axum:middleware high framework:axum:middleware:Next",
      "checked framework:axum:handler high framework:axum:handler:debug_handler",
      "me framework:axum:handler high framework:axum:handler:User",
      "page framework:axum:handler high framework:axum:handler:IntoResponse",
      "plain framework:axum:handler high framework:axum:handler:route",
      "routes framework:axum:registrar high framework:axum:registrar:Router::new framework:axum:registrar:route",
      "show framework:axum:handler high framework:axum:handler:Path",
      "stamp framework:axum:middleware high framework:axum:middleware:Response",
      "wrap framework:axum:registrar high framework:axum:registrar:layer",
    ])
  })

  it.each([
    ["another crate's of the same names", "use leptos_router::Router;", {}],
    ["another crate's, in a Component of axum", "use leptos_router::Router;", usesAxum],
    ["the file's own", "struct Router;", usesAxum],
  ])("leaves alone types that are %s", async (_, declares, extras) => {
    const ir = await scanOf(
      {
        "src/main.rs": rust(
          declares,
          'fn routes() -> Router { Router::new().route("/x", get(show)) }',
          "async fn show() -> String { fetch().await }",
        ),
      },
      extras,
    )
    expect(ir.symbols.filter(({ name }) => name === "routes")).toMatchObject([{ extKind: null }])
  })

  it("leaves alone what a path or a `use` says is another crate's or the workspace's", async () => {
    const ir = await scanOf(
      {
        "src/main.rs": rust(
          "use axum::Router;",
          "use crate::client::{Request, Response};",
          "use crate::state::State;",
          "async fn fetched(id: Uuid) -> Result<reqwest::Response, reqwest::Error> { get(id).await }",
          "async fn given(id: Uuid) -> Response { find(id).await }",
          "async fn asked(id: Uuid) -> Request { find(id).await }",
          'async fn routes(state: State) -> Router { Router::new().route("/x", axum::routing::get(users::show)) }',
        ),
      },
      usesAxum,
    )
    expect(classifiedIn(ir, "src/main.rs")).toEqual([
      "routes framework:axum:registrar high framework:axum:registrar:Router::new framework:axum:registrar:route",
    ])
  })

  it("reads names a glob brings in as axum's in a Component that uses it", async () => {
    const source = rust(
      "use crate::prelude::*;",
      'fn main() { let app = Router::new().route("/x", get(show)); }',
      "async fn show(State(app): State<App>) -> String { app.name().await }",
    )
    expect(routesServed(await scanOf({ "src/main.rs": source }))).toEqual([])
    expect(routesServed(await scanOf({ "src/main.rs": source }, usesAxum))).toEqual(["GET /x show"])
  })

  it("lists what a handler's arguments are read by, axum's own and plain data aside", async () => {
    const ir = await scanOf({
      "src/auth.rs": rust(
        "use axum::extract::FromRequestParts;",
        "pub struct User(i64);",
        "impl FromRequestParts<App> for User {",
        "    async fn from_request_parts(p: &mut Parts, _: &App) -> Result<Self, Error> { read(p) }",
        "}",
      ),
      "src/main.rs": rust(
        "mod auth;",
        "use axum::{body::Bytes, extract::{FromRequest, Path, State}, http::HeaderMap, Json};",
        "use auth::User;",
        "struct Checked<T>(T);",
        "impl<T> FromRequest<App> for Checked<T> {",
        "    async fn from_request(r: Request, _: &App) -> Result<Self, Error> { check(r) }",
        "}",
        "async fn a(State(app): State<App>, user: User, headers: HeaderMap, body: Bytes) { f() }",
        "async fn b(Path(id): Path<i64>, user: Option<User>, Json(body): Json<Order>) { f() }",
        "async fn c(user: Result<User, Error>, order: Checked<Json<Order>>) -> Json<i64> { f() }",
        "async fn d(Path(id): Path<i64>, order: signed::Body<Order>) { f() }",
      ),
    })

    const readBy = (name: string) => {
      const { middleware, calls } = symbolNamed({ ir }, name)
      return [middleware, calls.filter(({ target }) => target.includes("from_request"))]
    }
    const user = {
      target: "User.from_request_parts",
      resolved: "rs:src/auth.rs#User.from_request_parts",
    }
    expect(readBy("a")).toMatchObject([["User"], [user]])
    expect(readBy("b")).toMatchObject([["Option<User>"], [user]])
    expect(readBy("c")).toMatchObject([
      ["Result<User, Error>", "Checked<Json<Order>>"],
      [user, { target: "Checked.from_request", resolved: "rs:src/main.rs#Checked.from_request" }],
    ])
    expect(readBy("d")).toMatchObject([
      ["signed::Body<Order>"],
      [{ target: "signed.Body.from_request", resolved: null }],
    ])
  })
})

describe("scan — the routes a function registers", () => {
  it.each<[string, string[], string[]]>([
    [
      "each by the method it is called",
      [
        'let app = Router::new().route("/users/{id}", get(show).delete(list))',
        '    .route("/any", any(show))',
        '    .route("/on", on(MethodFilter::PUT.or(MethodFilter::PATCH), show))',
        '    .route("/made", MethodRouter::new().post(show))',
        '    .route("/merged", get(show).merge(post(list)));',
      ],
      [
        "* /any show",
        "POST /made show",
        "GET /merged show",
        "POST /merged list",
        "PATCH /on show",
        "PUT /on show",
        "DELETE /users/{id} list",
        "GET /users/{id} show",
      ],
    ],
    [
      "in the paths of either syntax",
      [
        'let app = Router::new().route("/a/:id/*rest", get(show)).route("/b/{*rest}", get(show))',
        '    .route("/c/{{x}}", get(show)).route("/d/{id}.json", get(show));',
      ],
      ["GET /a/{id}/{rest...} show", "GET /b/{rest...} show"],
    ],
    [
      "by what the file says of a path",
      [
        'let v = "v1";',
        'let app = Router::new().route(API, get(show)).route(concat!("/x", "/y"), get(show))',
        '    .route(&format!("{API}/{v}/{}/{{id}}/{0}", 7), get(show))',
        '    .route(&format!("{}/tail/{{id}}", base()), get(show));',
      ],
      ["GET */tail/{id} show", "GET /api show", "GET /api/v1/7/{id}/7 show", "GET /x/y show"],
    ],
    [
      "under what it is nested in, and beside what it is merged with",
      [
        'let users = Router::new().route("/", get(list)).route("/{id}", get(show));',
        'let app = Router::new().nest(API, Router::new().nest("/users", users))',
        '    .merge(Router::new().route("/merged", get(show)));',
      ],
      ["GET /api/users list", "GET /api/users/{id} show", "GET /merged show"],
    ],
    [
      "wherever a clone of its router is nested",
      [
        'let users = Router::new().route("/users", get(list));',
        'let app = Router::new().nest("/v1", users.clone()).nest("/v2", users.clone());',
        "let client = app.clone();",
        'let late = app.route("/late", get(show));',
      ],
      ["GET /late show", "GET /v1/users list", "GET /v2/users list"],
    ],
    [
      "in either branch, and what is assigned",
      [
        "let mut app = if beta() {",
        '    Router::new().route("/beta", get(show))',
        '} else { Router::new().route("/stable", get(show)) };',
        'if debug() { app = app.route("/debug", get(show)); }',
        'app = match mode() { Mode::A => app.route("/a", get(show)), _ => app };',
        "let handler = if beta() { get(show).put(show) } else { get(list) };",
        'app = Router::new().nest("/api", app).route("/either", handler);',
      ],
      [
        "GET /api/a show",
        "GET /api/beta show",
        "GET /api/debug show",
        "GET /api/stable show",
        "GET /either list",
        "GET /either show",
        "PUT /either show",
      ],
    ],
    [
      "itself where its own code or a service answers",
      [
        'let app = Router::new().route("/closure", get(|| async { "ok" }))',
        '    .route("/file", get_service(ServeFile::new("a")))',
        '    .route_service("/rpc", Rpc::new())',
        '    .nest_service("/assets", ServeDir::new("assets"));',
      ],
      ["* /assets/{path...} main", "GET /closure main", "GET /file main", "* /rpc main"],
    ],
    [
      "by a handler put behind a layer or given its state",
      [
        "let guarded = show.layer(middleware::from_fn(auth));",
        'let app = Router::new().route("/a", get(guarded)).route("/b", get(list.with_state(s)));',
      ],
      ["GET /a show", "GET /b list"],
    ],
    [
      "of a router it holds in another value",
      [
        'let server = Server { app: Box::new(Router::new().route("/held", get(show))) };',
        'let built = Ok(Router::new().route("/ok", get(show)).with_state(state)?);',
      ],
      ["GET /held show", "GET /ok show"],
    ],
  ])("%s", async (_, lines, expected) => {
    expect(routesServed(await scanOf({ "src/main.rs": main(...lines) }))).toEqual(expected)
  })

  it("places what another function gives where its caller does", async () => {
    const ir = await scanOf({
      "src/users.rs": rust(
        "use axum::{routing::{get, MethodRouter}, Router};",
        "pub struct Users { router: Router }",
        "impl Users {",
        '    pub fn routes() -> Router { Router::new().route("/{id}", get(show)) }',
        '    fn with_stats(mut self) -> Self { self.router = self.router.route("/s", get(stats)); self }',
        "}",
        "pub fn both() -> MethodRouter { let shown = get(show); shown.post(create) }",
        'pub fn add(app: Router) -> Result<Router, Error> { Ok(app.route("/added", get(show))) }',
        "pub async fn show() -> String { fetch().await }",
        "async fn create() -> String { fetch().await }",
        "async fn stats() -> String { fetch().await }",
      ),
      "src/main.rs": rust(
        "mod users;",
        "use axum::{routing::get, Router};",
        "fn api() -> Router {",
        "    if minimal() { return users::Users::routes(); }",
        '    Router::new().nest("/users", users::Users::routes()).route("/both", users::both())',
        "}",
        "#[tokio::main]",
        "async fn main() {",
        '    let app = users::add(Router::new().nest("/api", api())).unwrap();',
        "    axum::serve(listener, app.into_make_service()).await.unwrap();",
        "}",
      ),
    })
    expect(routesServed(ir)).toEqual(
      [
        "GET */s stats",
        "GET /added show",
        "GET /api/both show",
        "POST /api/both create",
        "GET /api/users/{id} show",
        "GET /api/{id} show",
      ].map((route) => route.replace("users.show", "show")),
    )
  })

  it.each([
    ["`axum::serve`", "axum::serve(listener, app).await"],
    ["`axum::Server`", "Server::bind(&addr).serve(app.into_make_service()).await"],
    [
      "its connection's address",
      "serve(app.into_make_service_with_connect_info::<SocketAddr>()).await",
    ],
  ])("serves at the root a router another function makes, by %s", async (_, serves) => {
    const ir = await scanOf({
      "src/app.rs": rust(
        "use axum::{routing::get, Router};",
        'pub async fn build() -> Result<Router> { Ok(Router::new().route("/x", get(show))) }',
        "async fn show() -> String { fetch().await }",
      ),
      "src/main.rs": rust(
        "mod app;",
        "use axum::Server;",
        "async fn main() {",
        "    let app = app::build().await.unwrap();",
        "    let app = app.layer(Trace::new());",
        `    ${serves};`,
        "}",
      ),
    })
    expect(routesServed(ir)).toEqual(["GET /x show"])
    expect(middlewareOf(ir, "main")).toEqual(['"use /" Trace::new()'])
  })

  it("places what a function gives under a name of its own for a router", async () => {
    const ir = await scanOf(
      {
        "src/users.rs": rust(
          "use crate::AppRouter;",
          "use axum::{routing::get, Router};",
          "async fn show() -> String { fetch().await }",
          "pub fn given() -> AppRouter { inner() }",
          'fn inner() -> AppRouter { let r = Router::new().route("/inner", get(show)); r }',
          'pub fn alone() -> AppRouter { Router::new().route("/alone", get(show)) }',
        ),
        "src/main.rs": rust(
          "use axum::{routing::get, Router};",
          "type AppRouter = Router<App>;",
          "async fn show() -> String { fetch().await }",
          "fn local() -> AppRouter { deeper() }",
          'fn deeper() -> AppRouter { with(Router::new().route("/deeper", get(show))) }',
          'fn with(app: AppRouter) -> AppRouter { app.route("/with", get(show)) }',
          "fn main() {",
          '    let app = Router::new().nest("/given", users::given()).nest("/local", local());',
          "}",
        ),
      },
      usesAxum,
    )
    expect(routesServed(ir)).toEqual([
      "GET */alone show",
      "GET /given/inner show",
      "GET /local/deeper show",
      "GET /local/with show",
    ])
  })

  it("leaves what the unit tests beside the routes register to the tests", async () => {
    const ir = await scanOf({
      "src/users.rs": rust(
        "use axum::{routing::get, Router};",
        "async fn list() -> String { fetch().await }",
        'pub fn router() -> Router { Router::new().route("/", get(list)) }',
        "#[tokio::test]",
        'async fn marked() { send(Router::new().route("/marked", get(list))).await }',
        "#[cfg(not(test))]",
        'fn built() -> Router { Router::new().route("/built", get(list)) }',
        "#[cfg(all(test, unix))]",
        "mod tests {",
        "    use super::*;",
        '    fn app() -> Router { Router::new().route("/list", get(list)) }',
        "    async fn asks() { send(Router::new().merge(router())).await }",
        "}",
      ),
      "src/main.rs": rust(
        "use axum::Router;",
        'fn main() { let app = Router::new().nest("/api/users", users::router()); }',
      ),
    })
    expect(routesServed(ir)).toEqual([
      "GET */built list",
      "GET /api/users list",
      "GET /marked marked",
    ])
  })

  it("reads a router another module of the workspace gives by its name", async () => {
    const source = rust(
      "use crate::web::{get, Router};",
      'fn main() { let app = Router::new().route("/x", get(show)); }',
      "async fn show() -> String { fetch().await }",
    )
    expect(routesServed(await scanOf({ "src/main.rs": source }))).toEqual([])
    expect(routesServed(await scanOf({ "src/main.rs": source }, usesAxum))).toEqual(["GET /x show"])
  })

  it("reads what is registered on a value no declaration types in a Component of axum", async () => {
    const source = rust(
      "use axum::routing::get;",
      "fn main() {",
      '    let app = builder::start().route("/x", get(show));',
      '    let page = client.route("/y", &body);',
      "}",
      "async fn show() -> String { fetch().await }",
    )
    expect(routesServed(await scanOf({ "src/main.rs": source }))).toEqual([])
    expect(routesServed(await scanOf({ "src/main.rs": source }, usesAxum))).toEqual(["GET /x show"])
  })
})

describe("scan — the layers around a route", () => {
  it.each<[string, string[], string[]]>([
    [
      "each around the routes registered before it, the last put on first",
      [
        'let app = Router::new().route("/a", get(show)).layer(middleware::from_fn(auth))',
        '    .route("/b", get(show)).route_layer(middleware::from_fn_with_state(s.clone(), log))',
        '    .route("/late", get(show));',
      ],
      ['"get /a" log', '"get /a" auth', '"get /b" log', '"get /late"'],
    ],
    [
      "those of a router, of a route and of a handler",
      [
        "let auth = middleware::from_fn(auth);",
        'let app = Router::new().route("/a", get(show.layer(Limit::new(5))).layer(auth).post(show))',
        "    .layer(Trace::default());",
      ],
      [
        '"get /a" Trace::default()',
        '"get /a" auth',
        '"get /a" Limit::new(5)',
        '"post /a" Trace::default()',
      ],
    ],
    [
      "a builder's and a tuple's in the order they are written",
      [
        'let app = Router::new().route("/a", get(show)).layer(',
        "    ServiceBuilder::new().layer(middleware::from_fn(log)).timeout(limit)",
        "        .option_layer(Some(cors)).layer(middleware::from_fn(auth)),",
        ").layer((Trace::new(), middleware::from_extractor::<User>()));",
      ],
      [
        '"get /a" Trace::new()',
        '"get /a" User',
        '"get /a" log',
        '"get /a" timeout(limit)',
        '"get /a" Some(cors)',
        '"get /a" auth',
      ],
    ],
    [
      "a layer by the chain that makes it, code in it aside",
      [
        "let cors = CorsLayer::new().allow_origin(Any).allow_methods([Method::GET]);",
        'let app = Router::new().route("/a", get(show)).layer(cors)',
        "    .layer(middleware::from_fn(|req, next| async { next.run(req).await }))",
        '    .layer(if strict() { Limit::new(1) } else { Limit::new(9) }).layer(guard!("a"));',
      ],
      [
        '"get /a" guard!("a")',
        '"get /a" Limit::new(1)',
        '"get /a" Limit::new(9)',
        '"get /a" CorsLayer::new().allow_origin(Any).allow_methods(…)',
      ],
    ],
    [
      "those of what it nests, before and after",
      [
        'let users = Router::new().route("/users", get(show)).layer(middleware::from_fn(auth));',
        'let app = Router::new().nest("/api", users).nest("/admin", admin::routes())',
        "    .layer(middleware::from_fn(log));",
      ],
      ['"get /api/users" log', '"get /api/users" auth', '"use /admin" log'],
    ],
  ])("lists %s", async (_, lines, expected) => {
    const ir = await scanOf({ "src/main.rs": main(...lines) })
    expect(middlewareOf(ir, "main")).toEqual(expected)
  })

  it("says what a function puts around the router it is handed", async () => {
    const ir = await scanOf({
      "src/main.rs": rust(
        "use axum::{routing::get, Router};",
        'fn with(app: Router) -> Router { app.route("/x", get(show)).layer(Trace::new()) }',
        "async fn show() -> String { fetch().await }",
      ),
    })
    expect(middlewareOf(ir, "with")).toEqual(['"use /" Trace::new()', '"get /x" Trace::new()'])
  })

  it("names each layer once for what a function is handed", async () => {
    const ir = await scanOf({
      "src/main.rs": rust(
        "use axum::{middleware::from_fn, routing::get, Router};",
        "fn with(app: Router) -> Router {",
        "    let app = app.layer(from_fn(one)).layer(from_fn(two));",
        '    app.route("/x", get(show)).layer(from_fn(three))',
        "}",
        "async fn show() -> String { fetch().await }",
      ),
    })
    expect(middlewareOf(ir, "with")).toEqual([
      '"use /" three',
      '"use /" two',
      '"use /" one',
      '"get /x" three',
    ])
  })

  it("calls the functions its layers run", async () => {
    const ir = await scanOf({
      "src/auth.rs": rust(
        "use axum::{extract::Request, middleware::Next, response::Response};",
        "pub struct Role;",
        "pub async fn require(req: Request, next: Next) -> Response { next.run(req).await }",
        "impl FromRequestParts<App> for Role {",
        "    async fn from_request_parts(p: &mut Parts, _: &App) -> Result<Self, Error> { read(p) }",
        "}",
      ),
      "src/main.rs": rust(
        "mod auth;",
        "use axum::{middleware::{from_extractor, from_fn}, routing::get, Router};",
        "use auth::Role;",
        "fn main() {",
        '    let app = Router::new().route("/x", get(|| async { "" }))',
        "        .layer(from_fn(auth::require))",
        "        .layer(from_extractor::<Role>());",
        "}",
      ),
    })
    const reached = symbolNamed({ ir }, "main").calls.filter(({ resolved }) => resolved !== null)
    expect(reached).toEqual([
      { target: "auth.require", line: 6, resolved: "rs:src/auth.rs#require" },
      {
        target: "Role.from_request_parts",
        line: 7,
        resolved: "rs:src/auth.rs#Role.from_request_parts",
      },
    ])
  })
})
