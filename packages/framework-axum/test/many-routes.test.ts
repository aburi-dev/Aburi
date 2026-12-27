import { langRustPlugin } from "@aburi/lang-rust"
import { classificationGrowth, extractFile } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { axumFrameworkPlugin } from "../src/index"

const HEAD = "use axum::{extract::Path, routing::get, Router};\n"

const lines = (count: number, line: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => line(i)).join("\n")

const build = (body: string) => `${HEAD}fn build() -> Router {\n${body}\n}\n`

describe("a file of many routes", () => {
  it.each([
    [
      "handlers",
      (count: number) =>
        `${HEAD}${lines(count, (i) => `async fn h${i}(Path(id): Path<i64>, user: User) -> i64 { f(id, ${i}) }`)}\n`,
    ],
    [
      "functions nothing says are handlers",
      (count: number) =>
        `${HEAD}${lines(count, (i) => `async fn h${i}() -> i64 { f(${i}) }`)}\n${build(
          `Router::new()${lines(count, (i) => `.route("/r${i}", get(h${i}))`)}`,
        )}`,
    ],
    [
      "routes chained in one statement",
      (count: number) =>
        build(`Router::new()${lines(count, (i) => `.route("/r${i}/{id}", get(h${i}).post(a))`)}`),
    ],
    [
      "routers within routers",
      (count: number) =>
        build(
          `let r0 = Router::new();\n${lines(count, (i) => `let r${i + 1} = Router::new().route("/a", get(h)).nest("/n", r${i});`)}\nr${count}`,
        ),
    ],
  ])("reads nodes in proportion to its %s", async (_, module) => {
    const growth = await classificationGrowth(
      langRustPlugin,
      axumFrameworkPlugin,
      "main.rs",
      module,
    )
    expect(growth).toBeLessThan(2)
  })

  it("reads a chain deeper than a reader that calls itself for each link could", async () => {
    const source = build(`Router::new()${'.route("/x", get(show))'.repeat(5_000)}`)
    const { ctx, candidates } = await extractFile(langRustPlugin, "main.rs", source)
    const [declared] = candidates

    expect(declared && axumFrameworkPlugin.classifySymbol(declared, ctx)?.middleware).toHaveLength(
      5_000,
    )
  })
})
