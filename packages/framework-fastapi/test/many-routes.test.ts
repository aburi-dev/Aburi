import { langPythonPlugin } from "@aburi/lang-python"
import { classificationGrowth } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { fastapiFrameworkPlugin } from "../src/index"

const module = (count: number, line: (i: number) => string) =>
  [
    "from fastapi import APIRouter, Depends",
    "router = APIRouter()",
    ...Array.from({ length: count }, (_, i) => line(i)),
    "",
  ].join("\n")

describe("a module of many registrations", () => {
  it.each([
    [
      "decorated functions",
      (i: number) =>
        `@router.get("/r${i}/{id}")\ndef r${i}(id, user=Depends(get_user)):\n    return ${i}`,
    ],
    [
      "registrations by a call",
      (i: number) => `router.add_api_route("/r${i}", handlers.r${i}, methods=["GET"])`,
    ],
    ["included routers", (i: number) => `router.include_router(m${i}.router, prefix="/m${i}")`],
  ])("reads nodes in proportion to its %s", async (_, line) => {
    const growth = await classificationGrowth(
      langPythonPlugin,
      fastapiFrameworkPlugin,
      "app/routes.py",
      (count) => module(count, line),
    )

    expect(growth).toBeLessThan(2)
  })
})
